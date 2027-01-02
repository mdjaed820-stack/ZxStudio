import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Chrome,
  CircleSlash,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  Image as ImageIcon,
  KeyRound,
  LifeBuoy,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Palette,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  isSafeBrandAssetUrl,
  resolveRuntimeOrigin,
  type AllApisTestResult,
  type BotIntroConfig,
  type CronRunRecord,
  type DeploymentLog,
  type DeploymentRecord,
  type LogStage,
  type ManagedDomainRecord,
  type SystemSettings,
} from '../../../lib/types';
import type {
  ActionResult,
  CreateManagedDomainInput,
  GithubTestResult,
  MasterDomainTestResult,
  SaveBotIntroInput,
  SaveSettingsInput,
  TakaPulsePaymentSettings,
  TestManagedDomainInput,
  UpdateManagedDomainInput,
} from '../../lib/controlStore';
import { formatRelativeDate } from '../StatusText';
import { BotIntroSettingsCard } from './BotIntroSettingsCard';
import { ManagedDomainsPoolCard } from './ManagedDomainsPoolCard';

interface AdminSettingsPanelProps {
  settings: SystemSettings;
  cronHistory: CronRunRecord[];
  cronEligibleCount: number;
  logs: DeploymentLog[];
  deployments: DeploymentRecord[];
  onSaveSettings: (next: SaveSettingsInput) => Promise<ActionResult>;
  onFetchPaymentSettings?: () => Promise<{
    ok: boolean;
    settings?: TakaPulsePaymentSettings;
    error?: string;
  }>;
  onSavePaymentSettings?: (input: {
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
  onUploadBrandAsset?: (target: 'logo' | 'favicon', dataUrl: string) => Promise<ActionResult>;
  onRemoveBrandAsset?: (target: 'logo' | 'favicon') => Promise<ActionResult>;
  onTestGithubConnection?: (inlineToken?: string) => Promise<GithubTestResult>;
  onTestAllApis?: () => Promise<AllApisTestResult>;
  onRunCron: () => void;
}

const ALLOWED_LOGO_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
]);

const ALLOWED_FAVICON_TYPES = new Set([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/svg+xml',
  'image/webp',
]);

const MAX_BRAND_BYTES = 512 * 1024; // 512 KB

export function AdminSettingsPanel({
  settings,
  cronHistory,
  cronEligibleCount,
  logs,
  deployments,
  onSaveSettings,
  onFetchPaymentSettings,
  onSavePaymentSettings,
  onFetchBotIntro,
  onSaveBotIntro,
  managedDomains = [],
  onFetchManagedDomains,
  onCreateManagedDomain,
  onUpdateManagedDomain,
  onDeleteManagedDomain,
  onTestManagedDomain,
  onUploadBrandAsset,
  onRemoveBrandAsset,
  onTestGithubConnection,
  onTestAllApis,
  onRunCron,
}: AdminSettingsPanelProps) {
  const [form, setForm] = useState<SystemSettings>(settings);
  const [googleSecretInput, setGoogleSecretInput] = useState('');
  const [clearGoogleSecret, setClearGoogleSecret] = useState(false);
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [clearGithubToken, setClearGithubToken] = useState(false);
  const [githubTesting, setGithubTesting] = useState(false);
  const [githubTestStatus, setGithubTestStatus] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [allApisTesting, setAllApisTesting] = useState(false);
  const [allApisResult, setAllApisResult] = useState<AllApisTestResult | null>(null);
  const [uploadingTarget, setUploadingTarget] = useState<'logo' | 'favicon' | null>(null);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [stageFilter, setStageFilter] = useState<'all' | LogStage>('all');
  const [logSearch, setLogSearch] = useState('');

  // Dedicated TakaPulse Payment Gateway state (hydrated dynamically via GET /api/admin/payment-settings)
  const [tpEnabled, setTpEnabled] = useState<boolean>(Boolean(settings.takapulse_enabled));
  const [tpBaseUrl, setTpBaseUrl] = useState<string>((settings.takapulse_gateway_url || '').replace(/\/+$/, ''));
  const [tpBrandKeyInput, setTpBrandKeyInput] = useState<string>('');
  const [tpHasBrandKey, setTpHasBrandKey] = useState<boolean>(Boolean(settings.takapulse_brand_key_configured));
  const [tpShowBrandKey, setTpShowBrandKey] = useState<boolean>(false);
  const [tpWebhookOverride, setTpWebhookOverride] = useState<string>('');
  const [tpLoading, setTpLoading] = useState<boolean>(false);
  const [tpSaving, setTpSaving] = useState<boolean>(false);
  const [tpFeedback, setTpFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setForm(settings);
    setGoogleSecretInput('');
    setClearGoogleSecret(false);
    setGithubTokenInput('');
    setClearGithubToken(false);
    setAdminPasswordInput('');
    setTpEnabled(Boolean(settings.takapulse_enabled));
    setTpBaseUrl((settings.takapulse_gateway_url || '').replace(/\/+$/, ''));
    setTpHasBrandKey(Boolean(settings.takapulse_brand_key_configured));
  }, [settings]);

  useEffect(() => {
    if (!onFetchPaymentSettings) return;
    let active = true;
    setTpLoading(true);
    void onFetchPaymentSettings()
      .then((res) => {
        if (!active || !res.ok || !res.settings) return;
        setTpEnabled(res.settings.takapulse_enabled);
        setTpBaseUrl(res.settings.takapulse_base_url);
        setTpHasBrandKey(res.settings.has_brand_key);
        if (res.settings.webhook_url) {
          setTpWebhookOverride(res.settings.webhook_url);
        }
      })
      .finally(() => {
        if (active) setTpLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onFetchPaymentSettings]);

  const detectedBrowserOrigin = resolveRuntimeOrigin();
  const activeOrigin = resolveRuntimeOrigin(form.site_url || form.master_panel_url);
  const googleRedirectUri = `${activeOrigin}/api/auth/google/callback`;
  const webhookUrl = tpWebhookOverride || `${activeOrigin}/api/webhooks/takapulse`;

  const deploymentMap = new Map(deployments.map((d) => [d.id, d.domain]));

  const filteredLogs = logs.filter((entry) => {
    if (stageFilter !== 'all' && entry.stage !== stageFilter) return false;
    if (!logSearch.trim()) return true;
    const q = logSearch.trim().toLowerCase();
    const dom = deploymentMap.get(entry.deployment_id)?.toLowerCase() ?? '';
    return (
      entry.message.toLowerCase().includes(q) ||
      entry.deployment_id.toLowerCase().includes(q) ||
      dom.includes(q)
    );
  });

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleBrandImageUpload = (
    target: 'logo' | 'favicon',
    e: ChangeEvent<HTMLInputElement>
  ) => {
    setFormError(null);
    setUploadNotice(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const allowed = target === 'logo' ? ALLOWED_LOGO_TYPES : ALLOWED_FAVICON_TYPES;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const inferredIco = target === 'favicon' && ext === 'ico';
    if (!allowed.has(file.type) && !inferredIco) {
      setFormError(
        target === 'logo'
          ? 'Site Logo must be a PNG, JPG, SVG, or WebP image.'
          : 'Favicon must be a PNG, ICO, SVG, or WebP image.'
      );
      return;
    }

    if (file.size > MAX_BRAND_BYTES) {
      setFormError('Uploaded image must be smaller than 512 KB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl || !isSafeBrandAssetUrl(dataUrl)) {
        setFormError('Could not validate uploaded image format.');
        return;
      }

      if (file.type === 'image/svg+xml' || dataUrl.startsWith('data:image/svg+xml')) {
        try {
          const base64 = dataUrl.split(',')[1] ?? '';
          const svgText = atob(base64).toLowerCase();
          if (
            svgText.includes('<script') ||
            svgText.includes('javascript:') ||
            svgText.includes('<foreignobject') ||
            svgText.includes('<iframe') ||
            /\son[a-z]+\s*=/.test(svgText)
          ) {
            setFormError('SVG file contains disallowed script or event handler attributes.');
            return;
          }
        } catch {
          setFormError('Invalid SVG file encoding.');
          return;
        }
      }

      setUploadingTarget(target);
      void (async () => {
        try {
          if (onUploadBrandAsset) {
            const res = await onUploadBrandAsset(target, dataUrl);
            if (!res.ok) {
              setFormError(res.message);
              return;
            }
            setForm((prev) => ({
              ...prev,
              [target === 'logo' ? 'logo_url' : 'favicon_url']: res.url ?? dataUrl,
            }));
            setUploadNotice(
              `${target === 'logo' ? 'Site Logo' : 'Favicon'} saved (${Math.max(1, Math.round(file.size / 1024))} KB) and applied live.`
            );
          } else {
            setForm((prev) => ({
              ...prev,
              [target === 'logo' ? 'logo_url' : 'favicon_url']: dataUrl,
            }));
            setUploadNotice(
              `${target === 'logo' ? 'Site Logo' : 'Favicon'} loaded (${Math.max(1, Math.round(file.size / 1024))} KB). Click Save Settings to publish.`
            );
          }
        } finally {
          setUploadingTarget(null);
        }
      })();
    };
    reader.onerror = () => {
      setFormError('Failed to read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveBrandImage = async (target: 'logo' | 'favicon') => {
    setFormError(null);
    setUploadNotice(null);
    setUploadingTarget(target);
    try {
      if (onRemoveBrandAsset) {
        const res = await onRemoveBrandAsset(target);
        if (!res.ok) {
          setFormError(res.message);
          return;
        }
      }
      setForm((prev) => ({
        ...prev,
        [target === 'logo' ? 'logo_url' : 'favicon_url']: null,
      }));
      setUploadNotice(`${target === 'logo' ? 'Site Logo' : 'Browser Favicon'} removed.`);
    } finally {
      setUploadingTarget(null);
    }
  };

  const handleTestGithub = async () => {
    if (!onTestGithubConnection) return;
    setGithubTestStatus(null);
    setGithubTesting(true);
    try {
      const res = await onTestGithubConnection(githubTokenInput.trim() || undefined);
      if (res.ok && res.username) {
        setGithubTestStatus({
          kind: 'success',
          text: `Connected as @${res.username}${res.name ? ` (${res.name})` : ''}`,
        });
      } else {
        setGithubTestStatus({
          kind: 'error',
          text: res.error ?? 'GitHub connection test failed.',
        });
      }
    } finally {
      setGithubTesting(false);
    }
  };

  const handleTestAllApis = async () => {
    if (!onTestAllApis) return;
    setAllApisTesting(true);
    try {
      const res = await onTestAllApis();
      setAllApisResult(res);
    } finally {
      setAllApisTesting(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setUploadNotice(null);
    setSaving(true);
    try {
      const res = await onSaveSettings({
        ...form,
        google_client_secret_raw: googleSecretInput.trim() || undefined,
        clear_google_secret: clearGoogleSecret,
        github_dispatch_token_raw: githubTokenInput.trim() || undefined,
        clear_github_token: clearGithubToken,
        admin_password_raw: adminPasswordInput.trim() || undefined,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setGoogleSecretInput('');
      setClearGoogleSecret(false);
      setGithubTokenInput('');
      setClearGithubToken(false);
      setAdminPasswordInput('');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTakaPulse = async (e: FormEvent) => {
    e.preventDefault();
    setTpFeedback(null);
    const normalizedUrl = tpBaseUrl.trim().replace(/\/+$/, '');
    setTpBaseUrl(normalizedUrl);

    if (!onSavePaymentSettings) {
      setTpFeedback({ kind: 'error', text: 'TakaPulse payment handler is unavailable.' });
      return;
    }

    setTpSaving(true);
    try {
      const res = await onSavePaymentSettings({
        takapulse_enabled: tpEnabled,
        takapulse_base_url: normalizedUrl,
        takapulse_brand_key: tpBrandKeyInput.trim() || undefined,
      });
      if (!res.ok) {
        setTpFeedback({ kind: 'error', text: res.message });
        return;
      }
      if (res.settings) {
        setTpEnabled(res.settings.takapulse_enabled);
        setTpBaseUrl(res.settings.takapulse_base_url);
        setTpHasBrandKey(res.settings.has_brand_key);
        if (res.settings.webhook_url) {
          setTpWebhookOverride(res.settings.webhook_url);
        }
      }
      setTpBrandKeyInput('');
      setTpShowBrandKey(false);
      setTpFeedback({ kind: 'success', text: res.message });
    } finally {
      setTpSaving(false);
    }
  };

  const safeLogoPreview = isSafeBrandAssetUrl(form.logo_url) ? form.logo_url : null;
  const safeFaviconPreview = isSafeBrandAssetUrl(form.favicon_url) ? form.favicon_url : null;
  const hasConfiguredSecret =
    !clearGoogleSecret &&
    Boolean(settings.google_client_secret_configured || settings.google_client_secret_enc);
  const hasConfiguredGithubToken =
    !clearGithubToken && Boolean(settings.github_token_configured);

  return (
    <div className="space-y-6">
      {/* ALL-IN-ONE PLATFORM API DIAGNOSTICS CARD */}
      <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-4 border border-sky-400/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                System &amp; Integrations API Diagnostics
              </h2>
              {allApisResult && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    allApisResult.summary.failed > 0
                      ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                      : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {allApisResult.summary.passed}/{allApisResult.summary.total} Passed
                  {allApisResult.summary.failed > 0 ? ` · ${allApisResult.summary.failed} Failed` : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Run a live non-destructive check across D1, R2, GitHub Actions, Managed Domains DNS, ROUTES_KV Router, Cloudflare Pool accounts, TakaPulse, Telegram Bot, and Google OAuth.
            </p>
          </div>

          <button
            type="button"
            disabled={allApisTesting || !onTestAllApis}
            onClick={() => void handleTestAllApis()}
            className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-60"
          >
            {allApisTesting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Testing All APIs…
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Test All APIs
              </>
            )}
          </button>
        </div>

        {allApisResult?.error && allApisResult.checks.length === 0 && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2"
          >
            <XCircle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
            <span>{allApisResult.error}</span>
          </div>
        )}

        {allApisResult && allApisResult.checks.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span className="text-emerald-300 font-medium">
                  {allApisResult.summary.passed} Online
                </span>
                <span className="text-rose-300 font-medium">
                  {allApisResult.summary.failed} Failed
                </span>
                <span className="text-amber-300 font-medium">
                  {allApisResult.summary.warnings} Warnings
                </span>
                <span className="text-slate-400">
                  {allApisResult.summary.unconfigured} Unconfigured
                </span>
              </div>
              <span className="font-mono text-slate-500">
                Checked {formatRelativeDate(allApisResult.tested_at)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {allApisResult.checks.map((item) => {
                const statusStyle =
                  item.status === 'ok'
                    ? 'border-emerald-500/25 bg-emerald-950/20'
                    : item.status === 'error'
                      ? 'border-rose-500/35 bg-rose-950/30'
                      : item.status === 'warning'
                        ? 'border-amber-500/30 bg-amber-950/20'
                        : 'border-white/[0.08] bg-[#070910]';

                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border p-3 space-y-1.5 ${statusStyle}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {item.status === 'ok' ? (
                          <CheckCircle2
                            className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : item.status === 'error' ? (
                          <XCircle
                            className="h-3.5 w-3.5 text-rose-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : item.status === 'warning' ? (
                          <AlertTriangle
                            className="h-3.5 w-3.5 text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <CircleSlash
                            className="h-3.5 w-3.5 text-slate-500 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-semibold text-white truncate">
                          {item.label}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                        {item.latency_ms}ms
                      </span>
                    </div>
                    <p
                      className={`text-[11px] leading-snug ${
                        item.status === 'error'
                          ? 'text-rose-200'
                          : item.status === 'warning'
                            ? 'text-amber-200'
                            : item.status === 'ok'
                              ? 'text-emerald-200/90'
                              : 'text-slate-400'
                      }`}
                    >
                      {item.summary}
                    </p>
                    {item.detail && (
                      <p className="text-[10px] font-mono text-slate-400 break-words leading-relaxed">
                        {item.detail}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* DEDICATED TAKAPULSE PAYMENT GATEWAY CARD */}
      <form
        id="takapulse-settings"
        onSubmit={handleSaveTakaPulse}
        className="awd-surface rounded-2xl p-5 sm:p-6 space-y-5 border border-indigo-400/20"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                TakaPulse Payment Gateway
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                  tpEnabled
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-white/[0.04] text-slate-400'
                }`}
              >
                {tpEnabled ? 'Active' : 'Disabled'}
              </span>
              {tpLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Syncing…
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Connect your dynamic TakaPulse checkout instance and Brand Key. Saved securely in D1 and loaded live during checkout and webhook verification.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
            <div className="flex items-center gap-2.5">
              <span id="tp-enable-label" className="text-xs font-medium text-slate-200">
                Enable TakaPulse
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={tpEnabled}
                aria-labelledby="tp-enable-label"
                onClick={() => {
                  setTpEnabled((prev) => !prev);
                  setTpFeedback(null);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  tpEnabled
                    ? 'bg-indigo-600 border-indigo-400/50'
                    : 'bg-[#06080f] border-white/20'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    tpEnabled ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <button
              type="submit"
              disabled={tpSaving}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {tpSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Settings
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tp-base-url" className="block text-xs font-medium text-slate-300 mb-1">
              App Base URL
            </label>
            <input
              id="tp-base-url"
              type="url"
              value={tpBaseUrl}
              onChange={(e) => {
                setTpBaseUrl(e.target.value);
                setTpFeedback(null);
              }}
              onBlur={() => setTpBaseUrl((prev) => prev.trim().replace(/\/+$/, ''))}
              placeholder="https://pay.yourdomain.com"
              className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Base origin without a trailing slash (e.g., <code className="font-mono text-indigo-300">https://pay.yourdomain.com</code>).
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="tp-brand-key"
                className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
              >
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Brand Key
              </label>
              {tpHasBrandKey && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="tp-brand-key"
                type={tpShowBrandKey ? 'text' : 'password'}
                value={tpBrandKeyInput}
                onChange={(e) => {
                  setTpBrandKeyInput(e.target.value);
                  setTpFeedback(null);
                }}
                placeholder={
                  tpHasBrandKey
                    ? '•••••••••••• (Saved — enter new key to replace)'
                    : 'Enter your TakaPulse Brand Key'
                }
                autoComplete="new-password"
                className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setTpShowBrandKey((prev) => !prev)}
                aria-label={tpShowBrandKey ? 'Hide Brand Key' : 'Show Brand Key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06]"
              >
                {tpShowBrandKey ? (
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Encrypted at rest in D1 <code className="font-mono text-indigo-300">settings</code>; leave blank to preserve the existing saved key.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-[#070910] border border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-400">
              Webhook URL (Auto-Detected — copy into TakaPulse dashboard)
            </div>
            <input
              type="text"
              readOnly
              value={webhookUrl}
              aria-label="TakaPulse Webhook URL"
              onFocus={(e) => e.currentTarget.select()}
              className="mt-1 w-full bg-transparent font-mono text-xs text-emerald-300 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => copyText('takapulse-webhook', webhookUrl)}
            className="h-8 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
          >
            {copiedKey === 'takapulse-webhook' ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy URL
              </>
            )}
          </button>
        </div>

        {tpFeedback && (
          <div
            role={tpFeedback.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
              tpFeedback.kind === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
            }`}
          >
            {tpFeedback.kind === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
            )}
            <span className="font-medium">{tpFeedback.text}</span>
          </div>
        )}
      </form>

      {/* DEDICATED CLOUDFLARE MANAGED DOMAINS POOL CARD */}
      <ManagedDomainsPoolCard
        managedDomains={managedDomains}
        onFetchManagedDomains={onFetchManagedDomains}
        onCreateManagedDomain={onCreateManagedDomain}
        onUpdateManagedDomain={onUpdateManagedDomain}
        onDeleteManagedDomain={onDeleteManagedDomain}
        onTestManagedDomain={onTestManagedDomain}
      />

      {/* DEDICATED CUSTOM INTRODUCTION & TELEGRAM BOT BRANDING CARD */}
      <BotIntroSettingsCard
        settings={settings}
        activeOrigin={activeOrigin}
        onFetchBotIntro={onFetchBotIntro}
        onSaveBotIntro={onSaveBotIntro}
      />

      <form onSubmit={handleSave} className="space-y-6">
        {/* SECTION 1: SITE BRANDING (LOGO, FAVICON, NAME & DYNAMIC DOMAIN) */}
        <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Palette className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                Site Branding &amp; Auto-Detected Domain
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Customize your white-label brand identity. Logo renders in Header, Sidebar, Checkout Card &amp; Footer; Favicon updates the browser tab icon automatically.
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="set-site-name" className="block text-xs font-medium text-slate-300 mb-1">
                Site Name
              </label>
              <input
                id="set-site-name"
                required
                maxLength={80}
                value={form.site_name}
                onChange={(e) => setForm({ ...form, site_name: e.target.value })}
                placeholder="Auto Web Delivery"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="set-site-tagline" className="block text-xs font-medium text-slate-300 mb-1">
                Site Tagline
              </label>
              <input
                id="set-site-tagline"
                maxLength={140}
                value={form.site_tagline}
                onChange={(e) => setForm({ ...form, site_tagline: e.target.value })}
                placeholder="Managed Web Apps & Instant Custom Domains"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Logo & Favicon Upload Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {/* Site Logo Upload */}
            <div className="rounded-xl bg-[#070910] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">Site Logo</div>
                  <div className="text-[11px] text-slate-400">
                    PNG, JPG, SVG, or WebP · Max 512 KB
                  </div>
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(e) => handleBrandImageUpload('logo', e)}
                  className="hidden"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploadingTarget === 'logo'}
                    onClick={() => logoInputRef.current?.click()}
                    className="h-8 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {uploadingTarget === 'logo' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {safeLogoPreview ? 'Change' : 'Upload'}
                  </button>
                  {safeLogoPreview && (
                    <button
                      type="button"
                      disabled={uploadingTarget === 'logo'}
                      onClick={() => void handleRemoveBrandImage('logo')}
                      aria-label="Remove site logo"
                      className="h-8 px-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-60 text-xs text-rose-300 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="h-16 rounded-lg bg-[#040508] border border-dashed border-white/[0.1] flex items-center justify-center px-4">
                {safeLogoPreview ? (
                  <img
                    src={safeLogoPreview}
                    alt="Uploaded site logo preview"
                    width={160}
                    height={44}
                    loading="lazy"
                    decoding="async"
                    className="max-h-11 max-w-full object-contain"
                  />
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                    <span>No custom logo uploaded (using text brand)</span>
                  </div>
                )}
              </div>
            </div>

            {/* Favicon Upload */}
            <div className="rounded-xl bg-[#070910] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">Browser Favicon</div>
                  <div className="text-[11px] text-slate-400">
                    PNG, ICO, SVG, or WebP · Square 32×32 or 64×64
                  </div>
                </div>
                <input
                  ref={faviconInputRef}
                  type="file"
                  accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,image/webp,.ico"
                  onChange={(e) => handleBrandImageUpload('favicon', e)}
                  className="hidden"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploadingTarget === 'favicon'}
                    onClick={() => faviconInputRef.current?.click()}
                    className="h-8 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {uploadingTarget === 'favicon' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {safeFaviconPreview ? 'Change' : 'Upload'}
                  </button>
                  {safeFaviconPreview && (
                    <button
                      type="button"
                      disabled={uploadingTarget === 'favicon'}
                      onClick={() => void handleRemoveBrandImage('favicon')}
                      aria-label="Remove favicon"
                      className="h-8 px-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-60 text-xs text-rose-300 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="h-16 rounded-lg bg-[#040508] border border-dashed border-white/[0.1] flex items-center justify-center px-4 gap-3">
                {safeFaviconPreview ? (
                  <>
                    <div className="h-10 w-10 rounded-lg bg-white/[0.06] border border-white/[0.1] flex items-center justify-center p-1.5">
                      <img
                        src={safeFaviconPreview}
                        alt="Uploaded favicon preview"
                        width={32}
                        height={32}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <span className="text-xs text-emerald-300">
                      Injected into <code className="font-mono">&lt;link rel=&quot;icon&quot;&gt;</code>
                    </span>
                  </>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Globe className="h-4 w-4" aria-hidden="true" />
                    <span>Default browser icon active</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Auto-Detected Origin & Optional site_url Override */}
          <div className="pt-4 border-t border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label htmlFor="set-site-url" className="text-xs font-medium text-slate-300">
                Optional <code className="font-mono text-indigo-300">site_url</code> Override (leave blank for automatic domain detection)
              </label>
              <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded self-start sm:self-auto">
                Live Origin: {activeOrigin || 'Auto-detected at runtime'}
              </span>
            </div>
            <input
              id="set-site-url"
              type="url"
              value={form.site_url}
              onChange={(e) => setForm({ ...form, site_url: e.target.value })}
              placeholder={detectedBrowserOrigin ? `Auto-detected: ${detectedBrowserOrigin}` : 'https://yourdomain.com'}
              className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[11px] text-slate-400">
              All API Docs, cURL examples, TakaPulse webhooks, and Google OAuth redirect URIs automatically use your active runtime domain without hardcoding.
            </p>
          </div>

          {uploadNotice && (
            <p role="status" className="text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-500/30 rounded-lg px-3 py-2">
              {uploadNotice}
            </p>
          )}
        </section>

        {/* SECTION 1B: GITHUB INTEGRATION (ENCRYPTED DISPATCH TOKEN + CONNECTION TEST) */}
        <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                GitHub Integration
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure your GitHub organization, encrypted workflow dispatch token (<code className="font-mono text-indigo-300">actions:write</code>), and default provisioning workflow.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                disabled={githubTesting}
                onClick={() => void handleTestGithub()}
                className="h-10 px-3.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {githubTesting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Testing…
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Test GitHub Connection
                  </>
                )}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="set-github-owner" className="block text-xs font-medium text-slate-300 mb-1">
                GitHub Owner / Org
              </label>
              <input
                id="set-github-owner"
                value={form.github_org}
                onChange={(e) => setForm({ ...form, github_org: e.target.value })}
                placeholder="ZxStudio"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="set-github-dispatch-token"
                  className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
                >
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                  GitHub Dispatch Token
                </label>
                {hasConfiguredGithubToken && (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Configured ••••••
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setClearGithubToken(true);
                        setGithubTokenInput('');
                      }}
                      className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
              <input
                id="set-github-dispatch-token"
                type="password"
                value={githubTokenInput}
                onChange={(e) => {
                  setGithubTokenInput(e.target.value);
                  if (clearGithubToken) setClearGithubToken(false);
                }}
                placeholder={
                  hasConfiguredGithubToken
                    ? 'Configured •••••• (paste new token to replace)'
                    : 'github_pat_... or ghp_...'
                }
                autoComplete="new-password"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {clearGithubToken && (
                <p className="text-[11px] text-amber-300 mt-1">
                  Saved token will be cleared when you click Save.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="set-github-workflow" className="block text-xs font-medium text-slate-300 mb-1">
                Default Workflow File
              </label>
              <input
                id="set-github-workflow"
                value={form.github_default_workflow ?? 'provision.yml'}
                onChange={(e) => setForm({ ...form, github_default_workflow: e.target.value })}
                placeholder="provision.yml"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Stored encrypted with AES-256-GCM in D1 <code className="font-mono text-indigo-300">settings</code> and never sent back to browsers. Workflow dispatch reads this encrypted token first and falls back to <code className="font-mono text-indigo-300">env.GITHUB_DISPATCH_TOKEN</code>.
          </p>

          {githubTestStatus && (
            <div
              role="status"
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                githubTestStatus.kind === 'success'
                  ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
              }`}
            >
              {githubTestStatus.kind === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span className="font-medium">{githubTestStatus.text}</span>
            </div>
          )}
        </section>

        {/* SECTION 2: GOOGLE LOGIN (OAUTH 2.0) */}
        <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Chrome className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                Google Login (OAuth 2.0)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Allow buyers to sign in or register in 1 click using Google. Client secret is encrypted at rest (AES-256-GCM) and never sent back to browsers.
              </p>
            </div>
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-200 cursor-pointer self-start sm:self-auto">
              <input
                type="checkbox"
                checked={form.google_login_enabled}
                onChange={(e) => setForm({ ...form, google_login_enabled: e.target.checked })}
                className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
              />
              Enable Google Login
            </label>
          </div>

          {/* 1-Click Copyable Authorized Redirect URI */}
          <div className="rounded-xl bg-[#070910] border border-indigo-400/20 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-indigo-200">
                Authorized Redirect URI (paste into Google Cloud Console)
              </span>
              <button
                type="button"
                onClick={() => copyText('google-redirect', googleRedirectUri)}
                className="h-7 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5"
              >
                {copiedKey === 'google-redirect' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    Copy URI
                  </>
                )}
              </button>
            </div>
            <code className="block rounded-lg bg-[#040508] border border-white/[0.08] px-3 py-2 font-mono text-xs text-indigo-300 overflow-x-auto select-all">
              {googleRedirectUri}
            </code>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="set-google-client-id" className="block text-xs font-medium text-slate-300 mb-1">
                Google Client ID
              </label>
              <input
                id="set-google-client-id"
                value={form.google_client_id}
                onChange={(e) => setForm({ ...form, google_client_id: e.target.value })}
                placeholder="1234567890-abc.apps.googleusercontent.com"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="set-google-client-secret" className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                  Google Client Secret
                </label>
                {hasConfiguredSecret && (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Encrypted {settings.google_client_secret_hint ?? '••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setClearGoogleSecret(true);
                        setGoogleSecretInput('');
                      }}
                      className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
              <input
                id="set-google-client-secret"
                type="password"
                value={googleSecretInput}
                onChange={(e) => {
                  setGoogleSecretInput(e.target.value);
                  if (clearGoogleSecret) setClearGoogleSecret(false);
                }}
                placeholder={
                  hasConfiguredSecret
                    ? 'Leave blank to keep encrypted secret, or paste new secret'
                    : 'GOCSPX-...'
                }
                autoComplete="new-password"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {clearGoogleSecret && (
                <p className="text-[11px] text-amber-300 mt-1">
                  Stored secret will be removed when you click Save Settings.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* SECTION 2B: SUPPORT LINKS & ADMIN PASSWORD */}
        <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <LifeBuoy className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                Support Links &amp; Admin Access
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Links saved here power the floating Support widget and Header/Footer Support modal across the storefront and buyer dashboard.
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="set-support-telegram" className="text-xs font-medium text-slate-300 mb-1 inline-flex items-center gap-1.5">
                <Send className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                Telegram Support Link / @handle
              </label>
              <input
                id="set-support-telegram"
                value={form.support_telegram ?? ''}
                onChange={(e) => setForm({ ...form, support_telegram: e.target.value })}
                placeholder="https://t.me/zxstudiosupport"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="set-support-whatsapp" className="text-xs font-medium text-slate-300 mb-1 inline-flex items-center gap-1.5">
                <MessageCircle className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                WhatsApp Link / Number
              </label>
              <input
                id="set-support-whatsapp"
                value={form.support_whatsapp ?? ''}
                onChange={(e) => setForm({ ...form, support_whatsapp: e.target.value })}
                placeholder="https://wa.me/8801700000123"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="set-support-email" className="text-xs font-medium text-slate-300 mb-1 inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Support Email Address
              </label>
              <input
                id="set-support-email"
                type="email"
                value={form.support_email ?? ''}
                onChange={(e) => setForm({ ...form, support_email: e.target.value })}
                placeholder="support@zxstudio.app"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.07] max-w-md">
            <label htmlFor="set-admin-password" className="text-xs font-medium text-slate-300 mb-1 inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Update Stored Admin Password (Optional)
            </label>
            <input
              id="set-admin-password"
              type="password"
              value={adminPasswordInput}
              onChange={(e) => setAdminPasswordInput(e.target.value)}
              placeholder="Leave blank to keep current password (min 8 chars)"
              autoComplete="new-password"
              className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Encrypted at rest in <code className="font-mono text-indigo-300">settings</code>. If <code className="font-mono text-indigo-300">ADMIN_API_SECRET</code> is set in Worker Secrets, it always takes priority.
            </p>
          </div>
        </section>

        {/* SECTION 3: MANUAL FALLBACK RECEIVERS, MASTER R2 & AUTOMATION RULES */}
        <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-bold text-white">
                Manual Fallback Receivers, Master R2 &amp; Automation Rules
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Fallback TrxID numbers sync to the Buyer Order modal alongside Master R2 and Cron settings.
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="set-bkash" className="block text-xs font-medium text-slate-300 mb-1">
                bKash Personal / Merchant Number (Fallback)
              </label>
              <input
                id="set-bkash"
                value={form.bkash_number}
                onChange={(e) => setForm({ ...form, bkash_number: e.target.value })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="set-nagad" className="block text-xs font-medium text-slate-300 mb-1">
                Nagad Receiver Number (Fallback)
              </label>
              <input
                id="set-nagad"
                value={form.nagad_number}
                onChange={(e) => setForm({ ...form, nagad_number: e.target.value })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="set-rocket" className="block text-xs font-medium text-slate-300 mb-1">
                Rocket Receiver Number (Fallback)
              </label>
              <input
                id="set-rocket"
                value={form.rocket_number}
                onChange={(e) => setForm({ ...form, rocket_number: e.target.value })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-white/[0.07]">
            <div>
              <label htmlFor="set-r2" className="block text-xs font-medium text-slate-300 mb-1">
                Centralized Master R2 Bucket
              </label>
              <input
                id="set-r2"
                required
                value={form.master_r2_bucket}
                onChange={(e) => setForm({ ...form, master_r2_bucket: e.target.value })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="set-gh-org" className="block text-xs font-medium text-slate-300 mb-1">
                GitHub Template Org / Owner (Synced)
              </label>
              <input
                id="set-gh-org"
                value={form.github_org}
                onChange={(e) => setForm({ ...form, github_org: e.target.value })}
                placeholder="ZxStudio"
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end pt-4 border-t border-white/[0.07]">
            <div>
              <label htmlFor="set-ns-hours" className="block text-xs font-medium text-slate-300 mb-1">
                NS Auto-Cleanup Deadline (Hours)
              </label>
              <input
                id="set-ns-hours"
                type="number"
                min={24}
                max={168}
                value={form.ns_deadline_hours}
                onChange={(e) => setForm({ ...form, ns_deadline_hours: Number(e.target.value) })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="set-billing-days" className="block text-xs font-medium text-slate-300 mb-1">
                Default Subscription Cycle (Days)
              </label>
              <input
                id="set-billing-days"
                type="number"
                min={7}
                max={365}
                value={form.default_billing_days}
                onChange={(e) => setForm({ ...form, default_billing_days: Number(e.target.value) })}
                className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <label className="flex items-center gap-2.5 h-10 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.auto_suspend_expired}
                onChange={(e) => setForm({ ...form, auto_suspend_expired: e.target.checked })}
                className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
              />
              Auto-suspend sites past renewal expiry via Cron
            </label>
          </div>

          {formError && (
            <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}
        </section>
      </form>

      {/* Cron Schedule & Run History */}
      <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Scheduled Cron Maintenance</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Runs every 6 hours (<code className="font-mono text-indigo-300">0 */6 * * *</code>) to delete abandoned pending zones and auto-suspend overdue sites.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunCron}
            className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Trigger Cron Now{cronEligibleCount > 0 ? ` (${cronEligibleCount})` : ''}
          </button>
        </div>

        <div className="overflow-x-auto border-t border-white/[0.07] pt-3">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-white/[0.07]">
                <th className="py-2 pr-4">Run ID</th>
                <th className="py-2 px-4">Executed</th>
                <th className="py-2 px-4 text-right">Stale Zones Deleted</th>
                <th className="py-2 px-4 text-right">Capacity Freed</th>
                <th className="py-2 pl-4 text-right">Expired Suspended</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] tabular-nums">
              {cronHistory.map((run) => (
                <tr key={run.id} className="text-slate-300">
                  <td className="py-2.5 pr-4 font-mono text-slate-200">{run.id}</td>
                  <td className="py-2.5 px-4 text-slate-400">{formatRelativeDate(run.ran_at)}</td>
                  <td className="py-2.5 px-4 text-right font-mono">{run.cleaned_zones}</td>
                  <td className="py-2.5 px-4 text-right font-mono text-emerald-400">
                    +{run.released_capacity}w
                  </td>
                  <td className="py-2.5 pl-4 text-right font-mono text-amber-300">
                    {run.suspended_sites}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Global Audit & Provisioning Logs */}
      <section className="awd-surface rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Global Audit &amp; Provisioning Logs</h2>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Showing {filteredLogs.length} of {logs.length} immutable pipeline events
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative">
              <Search
                className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter by account, domain, or message"
                aria-label="Filter global audit logs"
                className="h-9 pl-8 pr-3 w-full sm:w-56 rounded-lg bg-[#06080f] border border-white/[0.1] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-lg max-w-full overflow-x-auto">
              {(
                ['all', 'permissions', 'payment', 'allocation', 'dns', 'dispatch', 'deploy', 'cron'] as Array<
                  'all' | LogStage
                >
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded-md transition-colors whitespace-nowrap ${
                    stageFilter === st
                      ? 'awd-btn-primary text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        <ol className="divide-y divide-white/[0.06] max-h-96 overflow-y-auto pr-1">
          {filteredLogs.length === 0 ? (
            <li className="py-6 text-center text-xs text-slate-400">
              No audit events match your filter.
            </li>
          ) : (
            filteredLogs.map((entry) => {
              const domain = deploymentMap.get(entry.deployment_id) ?? entry.deployment_id;
              return (
                <li key={entry.id} className="py-3 first:pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-medium capitalize ${
                          entry.level === 'success'
                            ? 'text-emerald-400'
                            : entry.level === 'warn'
                              ? 'text-amber-400'
                              : entry.level === 'error'
                                ? 'text-rose-400'
                                : 'text-indigo-300'
                        }`}
                      >
                        {entry.stage} · {entry.level}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="font-mono text-slate-300 truncate">{domain}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                      {formatRelativeDate(entry.created_at)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">{entry.message}</p>
                </li>
              );
            })
          )}
        </ol>
      </section>
    </div>
  );
}
