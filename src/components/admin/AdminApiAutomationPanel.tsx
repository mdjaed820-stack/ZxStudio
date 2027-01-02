import {
  BellRing,
  Check,
  Copy,
  KeyRound,
  Loader2,
  PackageCheck,
  Plus,
  Power,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ALL_ADMIN_API_SCOPES,
  type AdminApiKeyRecord,
  type AdminApiScope,
  type CatalogPluginManifestItem,
  type CouponDiscountType,
  type CouponRecord,
  type InstalledPluginRecord,
  type OutgoingWebhookConfig,
} from '../../../lib/types';

type AutomationSubTab = 'keys' | 'webhooks' | 'coupons' | 'plugins' | 'docs';

interface StatusBanner {
  tone: 'success' | 'error';
  text: string;
}

function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function adminFetchJson<T>(
  url: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const headers = new Headers(init.headers ?? {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  return { ok: res.ok, status: res.status, data };
}

export function AdminApiAutomationPanel() {
  const [subTab, setSubTab] = useState<AutomationSubTab>('keys');
  const [loading, setLoading] = useState<boolean>(true);
  const [banner, setBanner] = useState<StatusBanner | null>(null);

  // API Keys state
  const [apiKeys, setApiKeys] = useState<AdminApiKeyRecord[]>([]);
  const [newKeyName, setNewKeyName] = useState<string>('');
  const [selectedScopes, setSelectedScopes] = useState<AdminApiScope[]>([...ALL_ADMIN_API_SCOPES]);
  const [creatingKey, setCreatingKey] = useState<boolean>(false);
  const [revealedRawKey, setRevealedRawKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  // Outgoing Webhooks state
  const [webhookEnabled, setWebhookEnabled] = useState<boolean>(true);
  const [webhookUrl, setWebhookUrl] = useState<string>('');
  const [telegramBotTokenInput, setTelegramBotTokenInput] = useState<string>('');
  const [telegramBotTokenConfigured, setTelegramBotTokenConfigured] = useState<boolean>(false);
  const [telegramBotTokenHint, setTelegramBotTokenHint] = useState<string | null>(null);
  const [adminChatId, setAdminChatId] = useState<string>('');
  const [savingWebhook, setSavingWebhook] = useState<boolean>(false);
  const [testingWebhook, setTestingWebhook] = useState<boolean>(false);

  // Coupons state
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [couponCode, setCouponCode] = useState<string>('');
  const [couponType, setCouponType] = useState<CouponDiscountType>('percent');
  const [couponValue, setCouponValue] = useState<string>('15');
  const [couponMaxUses, setCouponMaxUses] = useState<string>('');
  const [couponExpiresAt, setCouponExpiresAt] = useState<string>('');
  const [savingCoupon, setSavingCoupon] = useState<boolean>(false);
  const [busyCouponId, setBusyCouponId] = useState<string | null>(null);

  // Remote Plugins & Built-in Catalog state
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>([]);
  const [catalogPlugins, setCatalogPlugins] = useState<CatalogPluginManifestItem[]>([]);
  const [pluginUrl, setPluginUrl] = useState<string>('');
  const [installingPlugin, setInstallingPlugin] = useState<boolean>(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [keysRes, webhooksRes, couponsRes, pluginsRes, catalogRes] = await Promise.all([
        adminFetchJson<{ ok?: boolean; api_keys?: AdminApiKeyRecord[] }>('/api/admin/api-keys'),
        adminFetchJson<{ ok?: boolean; config?: OutgoingWebhookConfig }>('/api/admin/webhooks'),
        adminFetchJson<{ ok?: boolean; coupons?: CouponRecord[] }>('/api/admin/coupons'),
        adminFetchJson<{ ok?: boolean; plugins?: InstalledPluginRecord[] }>('/api/admin/plugins'),
        adminFetchJson<{ ok?: boolean; plugins?: CatalogPluginManifestItem[] }>(
          '/api/v1/plugins/catalog'
        ),
      ]);

      if (keysRes.ok && Array.isArray(keysRes.data.api_keys)) {
        setApiKeys(keysRes.data.api_keys);
      }
      if (webhooksRes.ok && webhooksRes.data.config) {
        const cfg = webhooksRes.data.config;
        setWebhookEnabled(cfg.enabled);
        setWebhookUrl(cfg.telegram_webhook_url);
        setTelegramBotTokenConfigured(cfg.telegram_bot_token_configured);
        setTelegramBotTokenHint(cfg.telegram_bot_token_hint);
        setAdminChatId(cfg.admin_chat_id);
      }
      if (couponsRes.ok && Array.isArray(couponsRes.data.coupons)) {
        setCoupons(couponsRes.data.coupons);
      }
      if (pluginsRes.ok && Array.isArray(pluginsRes.data.plugins)) {
        setPlugins(pluginsRes.data.plugins);
      }
      if (catalogRes.ok && Array.isArray(catalogRes.data.plugins)) {
        setCatalogPlugins(catalogRes.data.plugins);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      setBanner({ tone: 'error', text: 'Clipboard copy is blocked by browser permissions.' });
    }
  };

  const toggleScope = (scope: AdminApiScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCreateApiKey = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = newKeyName.trim();
    if (trimmed.length < 2) {
      setBanner({ tone: 'error', text: 'Enter a descriptive key name (at least 2 characters).' });
      return;
    }
    if (selectedScopes.length === 0) {
      setBanner({ tone: 'error', text: 'Select at least one API permission scope.' });
      return;
    }
    setCreatingKey(true);
    setBanner(null);
    try {
      const res = await adminFetchJson<{
        ok?: boolean;
        raw_key?: string;
        api_key?: AdminApiKeyRecord;
      }>('/api/admin/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed, scopes: selectedScopes }),
      });
      if (!res.ok || !res.data.api_key) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to create API key.' });
        return;
      }
      setApiKeys((prev) => [res.data.api_key!, ...prev]);
      setRevealedRawKey(res.data.raw_key ?? null);
      setNewKeyName('');
      setBanner({
        tone: 'success',
        text: 'API key generated. Copy it now—it will not be shown again.',
      });
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    setBusyKeyId(id);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean }>(`/api/admin/api-keys/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
      });
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to revoke API key.' });
        return;
      }
      setApiKeys((prev) => prev.map((k) => (k.id === id ? { ...k, is_active: false } : k)));
      setBanner({ tone: 'success', text: 'API key revoked immediately.' });
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (id: string) => {
    setBusyKeyId(id);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean }>(`/api/admin/api-keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to delete API key.' });
        return;
      }
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
      setBanner({ tone: 'success', text: 'API key deleted.' });
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleSaveWebhooks = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSavingWebhook(true);
    setBanner(null);
    try {
      const payload: Record<string, unknown> = {
        enabled: webhookEnabled,
        telegram_webhook_url: webhookUrl.trim(),
        admin_chat_id: adminChatId.trim(),
      };
      if (telegramBotTokenInput.trim()) {
        payload.telegram_bot_token = telegramBotTokenInput.trim();
      }
      const res = await adminFetchJson<{ ok?: boolean; config?: OutgoingWebhookConfig }>(
        '/api/admin/webhooks',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok || !res.data.config) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to save alert settings.' });
        return;
      }
      const cfg = res.data.config;
      setWebhookEnabled(cfg.enabled);
      setWebhookUrl(cfg.telegram_webhook_url);
      setTelegramBotTokenConfigured(cfg.telegram_bot_token_configured);
      setTelegramBotTokenHint(cfg.telegram_bot_token_hint);
      setAdminChatId(cfg.admin_chat_id);
      setTelegramBotTokenInput('');
      setBanner({ tone: 'success', text: 'Outgoing Telegram & webhook alert settings saved.' });
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleClearBotToken = async () => {
    setSavingWebhook(true);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean; config?: OutgoingWebhookConfig }>(
        '/api/admin/webhooks',
        {
          method: 'PUT',
          body: JSON.stringify({ clear_bot_token: true }),
        }
      );
      if (res.ok && res.data.config) {
        setTelegramBotTokenConfigured(false);
        setTelegramBotTokenHint(null);
        setBanner({ tone: 'success', text: 'Stored Telegram Bot token cleared.' });
      }
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean; channels_sent?: string[]; errors?: string[] }>(
        '/api/admin/webhooks/test',
        { method: 'POST' }
      );
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Test alert failed.' });
        return;
      }
      const sent = (res.data.channels_sent ?? []).join(', ');
      setBanner({
        tone: 'success',
        text: sent ? `Test alert delivered via: ${sent}.` : 'Test alert dispatched.',
      });
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleSaveCoupon = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const numericVal = Number(couponValue);
    if (!couponCode.trim() || !Number.isFinite(numericVal) || numericVal <= 0) {
      setBanner({ tone: 'error', text: 'Enter a valid coupon code and positive discount value.' });
      return;
    }
    setSavingCoupon(true);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean; coupon?: CouponRecord }>('/api/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: couponCode.trim().toUpperCase(),
          discount_type: couponType,
          discount_value: numericVal,
          max_uses: couponMaxUses.trim() ? Number(couponMaxUses.trim()) : null,
          expires_at: couponExpiresAt.trim() ? new Date(couponExpiresAt.trim()).toISOString() : null,
          is_active: true,
        }),
      });
      if (!res.ok || !res.data.coupon) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to save coupon.' });
        return;
      }
      const saved = res.data.coupon;
      setCoupons((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
      setCouponCode('');
      setCouponMaxUses('');
      setCouponExpiresAt('');
      setBanner({ tone: 'success', text: `Promo code "${saved.code}" saved.` });
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleDeleteCoupon = async (id: string) => {
    setBusyCouponId(id);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean }>(`/api/admin/coupons/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to delete coupon.' });
        return;
      }
      setCoupons((prev) => prev.filter((c) => c.id !== id));
      setBanner({ tone: 'success', text: 'Coupon removed.' });
    } finally {
      setBusyCouponId(null);
    }
  };

  const installPluginFromPayload = async (payload: { url?: string; slug?: string }) => {
    setInstallingPlugin(true);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean; plugin?: InstalledPluginRecord }>(
        '/api/admin/plugins/install',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok || !res.data.plugin) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to install plugin.' });
        return false;
      }
      const installed = res.data.plugin;
      setPlugins((prev) => [installed, ...prev.filter((p) => p.id !== installed.id)]);
      setCatalogPlugins((prev) =>
        prev.map((item) =>
          item.name.toLowerCase() === installed.name.toLowerCase() ||
          item.manifest_url.toLowerCase() === installed.source_url.toLowerCase()
            ? { ...item, installed: true }
            : item
        )
      );
      setBanner({
        tone: 'success',
        text: `Installed "${installed.name}" v${installed.version}.`,
      });
      return true;
    } finally {
      setInstallingPlugin(false);
    }
  };

  const handleInstallPlugin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const rawInput = pluginUrl.trim();
    if (!rawInput) {
      setBanner({
        tone: 'error',
        text: 'Enter a built-in plugin slug (e.g. boostgrid) or a https:// manifest URL.',
      });
      return;
    }
    const isUrlOrPath = rawInput.includes('://') || rawInput.startsWith('/');
    const ok = await installPluginFromPayload(isUrlOrPath ? { url: rawInput } : { slug: rawInput });
    if (ok) {
      setPluginUrl('');
    }
  };

  const handleTogglePlugin = async (plugin: InstalledPluginRecord) => {
    setBusyPluginId(plugin.id);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean; is_enabled?: boolean }>(
        `/api/admin/plugins/${encodeURIComponent(plugin.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_enabled: !plugin.is_enabled }),
        }
      );
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to update plugin status.' });
        return;
      }
      setPlugins((prev) =>
        prev.map((p) => (p.id === plugin.id ? { ...p, is_enabled: !plugin.is_enabled } : p))
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleUninstallPlugin = async (id: string) => {
    setBusyPluginId(id);
    setBanner(null);
    try {
      const res = await adminFetchJson<{ ok?: boolean }>(`/api/admin/plugins/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.data.error ?? 'Failed to uninstall plugin.' });
        return;
      }
      setPlugins((prev) => prev.filter((p) => p.id !== id));
      setBanner({ tone: 'success', text: 'Plugin uninstalled.' });
    } finally {
      setBusyPluginId(null);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://jahid.one';

  const tabs: Array<{ id: AutomationSubTab; label: string; count?: number; icon: typeof KeyRound }> = [
    { id: 'keys', label: 'API Keys', count: apiKeys.filter((k) => k.is_active).length, icon: KeyRound },
    { id: 'webhooks', label: 'Telegram Alerts', icon: BellRing },
    { id: 'coupons', label: 'Coupons', count: coupons.filter((c) => c.is_active).length, icon: Tag },
    { id: 'plugins', label: 'Remote Plugins', count: plugins.length, icon: PackageCheck },
    { id: 'docs', label: 'Bot API Docs', icon: Terminal },
  ];

  const apiQuickRefSnippet = `# External Admin & Automation API (Python aiogram / curl)
BASE="${origin}/api/v1/admin"
KEY="zx_live_your_api_key_here"

# 1. Live Dashboard Stats
curl -s "$BASE/stats" -H "X-Admin-API-Key: $KEY"

# 2. List Users / Update Role, Status, or Reset Password
curl -s "$BASE/users?search=&limit=50&offset=0" -H "X-Admin-API-Key: $KEY"
curl -s -X PATCH "$BASE/users/USER_ID" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"status":"active","role":"reseller","new_password":"NewStrongPassword123"}'

# 3. Credit / Debit User Wallet Atomically
curl -s -X POST "$BASE/users/USER_ID/balance" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"amount":500,"type":"credit","reason":"Telegram bot topup"}'

# 4. Purchase / Provision Website for Any User
curl -s -X POST "$BASE/orders/purchase-for-user" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"user_id":"USER_ID","product_id":"PRODUCT_ID","subdomain":"shop1","billing_mode":"mark_paid","auto_deploy":true}'

# 5. Live Orders List & Lifecycle Actions (suspend | resume | renew | redeploy | update_domain | delete)
curl -s "$BASE/orders?status=live&limit=50" -H "X-Admin-API-Key: $KEY"
curl -s -X POST "$BASE/orders/ORDER_ID/action" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"action":"renew","days":30}'
curl -s -X POST "$BASE/orders/ORDER_ID/action" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"action":"redeploy"}'

# 6. Pricing, Maintenance Mode & Promo Codes
curl -s -X PATCH "$BASE/products/PRODUCT_ID" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"price":1499,"is_active":true,"maintenance_mode":false}'
curl -s -X POST "$BASE/coupons" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"code":"WELCOME20","discount_type":"percent","discount_value":20,"max_uses":100,"is_active":true}'

# 7. Demo Redeploy & Built-in / Remote Plugin Installer (.install)
curl -s -X POST "$BASE/demos/DEMO_ID/redeploy" -H "X-Admin-API-Key: $KEY" -d '{}'
curl -s "${origin}/api/v1/plugins/catalog"
curl -s -X POST "$BASE/plugins/install" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"slug":"boostgrid"}'
curl -s -X POST "$BASE/plugins/install" -H "X-Admin-API-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"${origin}/api/v1/plugins/catalog/boostgrid"}'`;

  return (
    <div className="space-y-5">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-[0_0_16px_rgba(99,102,241,0.35)]'
                    : 'bg-white/[0.04] text-slate-300 border border-white/10 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden={true} />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                      active ? 'bg-white/20 text-white' : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="h-9 px-3 rounded-xl text-xs font-medium bg-white/[0.04] border border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden={true} />
          Refresh
        </button>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 border ${
            banner.tone === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.tone === 'success' ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden={true} />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" aria-hidden={true} />
            )}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[11px] opacity-75 hover:opacity-100 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: API KEYS MANAGER */}
      {subTab === 'keys' && (
        <div className="space-y-4">
          {revealedRawKey && (
            <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-amber-200">
                  New Admin API Key Generated — Copy Now (Shown Once)
                </p>
                <button
                  type="button"
                  onClick={() => setRevealedRawKey(null)}
                  className="text-[11px] text-amber-300/80 hover:text-amber-200 underline"
                >
                  Hide key
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-slate-950/90 border border-amber-400/30 text-xs font-mono text-amber-100 break-all">
                  {revealedRawKey}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(revealedRawKey, 'raw-key')}
                  className="h-9 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {copiedId === 'raw-key' ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden={true} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden={true} />
                      Copy Key
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Create New Key Form */}
          <form onSubmit={handleCreateApiKey} className="awd-surface rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-white">Generate External Admin API Key</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Authenticate Telegram bots (aiogram) or external automation scripts via{' '}
                <code className="text-indigo-300">X-Admin-API-Key</code> or{' '}
                <code className="text-indigo-300">Authorization: Bearer</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-300 mb-1.5">
                  Key Label
                </label>
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="e.g. Telegram Reseller Bot (Production)"
                  className="w-full h-10 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={creatingKey}
                  className="w-full awd-btn-primary h-10 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {creatingKey ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden={true} />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden={true} />
                  )}
                  Generate Key
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-300">
                  Permission Scopes ({selectedScopes.length}/{ALL_ADMIN_API_SCOPES.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedScopes(
                      selectedScopes.length === ALL_ADMIN_API_SCOPES.length
                        ? []
                        : [...ALL_ADMIN_API_SCOPES]
                    )
                  }
                  className="text-[11px] text-indigo-300 hover:text-indigo-200"
                >
                  {selectedScopes.length === ALL_ADMIN_API_SCOPES.length
                    ? 'Clear all'
                    : 'Select all'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ADMIN_API_SCOPES.map((scope) => {
                  const checked = selectedScopes.includes(scope);
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => toggleScope(scope)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors ${
                        checked
                          ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                          : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {scope}
                    </button>
                  );
                })}
              </div>
            </div>
          </form>

          {/* Existing Keys List */}
          <div className="awd-surface rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Issued API Keys ({apiKeys.length})
              </h3>
            </div>
            {apiKeys.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No external API keys created yet. Generate one above to connect your bot.
              </div>
            ) : (
              <div className="divide-y divide-white/10">
                {apiKeys.map((k) => (
                  <div
                    key={k.id}
                    className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">{k.name}</span>
                        <code className="px-2 py-0.5 rounded bg-slate-950/80 border border-white/10 text-[11px] font-mono text-indigo-200">
                          {k.key_prefix}
                        </code>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            k.is_active
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          }`}
                        >
                          {k.is_active ? 'Active' : 'Revoked'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {k.scopes.map((sc) => (
                          <span
                            key={sc}
                            className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[10px] font-mono text-slate-400"
                          >
                            {sc}
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Created {formatIsoShort(k.created_at)} · Last used{' '}
                        {formatIsoShort(k.last_used_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {k.is_active && (
                        <button
                          type="button"
                          disabled={busyKeyId === k.id}
                          onClick={() => void handleRevokeKey(k.id)}
                          className="h-8 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-[11px] font-medium text-amber-200 disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyKeyId === k.id}
                        onClick={() => void handleDeleteKey(k.id)}
                        className="h-8 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden={true} />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: OUTGOING TELEGRAM & WEBHOOK ALERTS */}
      {subTab === 'webhooks' && (
        <form onSubmit={handleSaveWebhooks} className="awd-surface rounded-2xl p-4 sm:p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">Outgoing Telegram &amp; Webhook Alerts</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Receive instant, non-blocking notifications whenever a new order is placed, a payment is verified, or a deployment fails.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={webhookEnabled}
                onChange={(e) => setWebhookEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-slate-900 text-indigo-500 focus:ring-indigo-500"
              />
              <span>Alerts Enabled</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                Telegram Bot Token (Encrypted in D1)
              </label>
              <input
                type="password"
                value={telegramBotTokenInput}
                onChange={(e) => setTelegramBotTokenInput(e.target.value)}
                placeholder={
                  telegramBotTokenConfigured
                    ? `Configured (${telegramBotTokenHint ?? 'masked'}) — enter new token to rotate`
                    : '123456789:AAH...'
                }
                className="w-full h-10 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              {telegramBotTokenConfigured && (
                <div className="flex items-center justify-between text-[11px] text-emerald-300">
                  <span>Stored securely ({telegramBotTokenHint ?? 'configured'})</span>
                  <button
                    type="button"
                    onClick={() => void handleClearBotToken()}
                    className="text-rose-300 hover:text-rose-200 underline"
                  >
                    Clear token
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                Admin Telegram Chat ID
              </label>
              <input
                type="text"
                value={adminChatId}
                onChange={(e) => setAdminChatId(e.target.value)}
                placeholder="e.g. -1001234567890 or 629182734"
                className="w-full h-10 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <p className="text-[11px] text-slate-500">
                Numeric chat/group ID or public @channel username.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-300">
              Custom Outgoing Webhook URL (Optional HTTPS Endpoint)
            </label>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://bot.yourdomain.com/hooks/zxstudio"
              className="w-full h-10 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
            />
            <p className="text-[11px] text-slate-500">
              Receives JSON POSTs with <code className="text-slate-300">X-ZxStudio-Event</code> header (
              <code className="text-slate-300">order.created</code>,{' '}
              <code className="text-slate-300">payment.verified</code>,{' '}
              <code className="text-slate-300">deployment.failed</code>).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={savingWebhook}
              className="awd-btn-primary h-9 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingWebhook && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden={true} />}
              Save Alert Settings
            </button>
            <button
              type="button"
              disabled={testingWebhook}
              onClick={() => void handleTestWebhook()}
              className="h-9 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {testingWebhook ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden={true} />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden={true} />
              )}
              Send Test Alert
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PROMO CODES & COUPONS */}
      {subTab === 'coupons' && (
        <div className="space-y-4">
          <form onSubmit={handleSaveCoupon} className="awd-surface rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-white">Create or Update Promo Code</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Also controllable remotely via <code className="text-indigo-300">POST /api/v1/admin/coupons</code>.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Code</label>
                <input
                  type="text"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder="EID20"
                  className="w-full h-9 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Type</label>
                <select
                  value={couponType}
                  onChange={(e) => setCouponType(e.target.value === 'fixed' ? 'fixed' : 'percent')}
                  className="w-full h-9 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white focus:outline-none focus:border-indigo-400"
                >
                  <option value="percent">Percent (%)</option>
                  <option value="fixed">Fixed (BDT)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Value</label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={couponValue}
                  onChange={(e) => setCouponValue(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Max Uses (optional)
                </label>
                <input
                  type="number"
                  min={1}
                  value={couponMaxUses}
                  onChange={(e) => setCouponMaxUses(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full h-9 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Expires At (optional)
                </label>
                <input
                  type="datetime-local"
                  value={couponExpiresAt}
                  onChange={(e) => setCouponExpiresAt(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white focus:outline-none focus:border-indigo-400"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingCoupon}
              className="awd-btn-primary h-9 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingCoupon ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden={true} />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden={true} />
              )}
              Save Coupon
            </button>
          </form>

          <div className="awd-surface rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Promo Codes ({coupons.length})
              </h3>
            </div>
            {coupons.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No coupons created yet.
              </div>
            ) : (
              <div className="divide-y divide-white/10">
                {coupons.map((cpn) => (
                  <div
                    key={cpn.id}
                    className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-xs font-mono font-semibold text-indigo-200">
                          {cpn.code}
                        </code>
                        <span className="text-xs font-semibold text-white">
                          {cpn.discount_type === 'percent'
                            ? `${cpn.discount_value}% OFF`
                            : `৳${cpn.discount_value} OFF`}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            cpn.is_active
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-500/15 text-slate-400 border border-white/10'
                          }`}
                        >
                          {cpn.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Used {cpn.used_count} / {cpn.max_uses ?? '∞'} · Expires:{' '}
                        {cpn.expires_at ? formatIsoShort(cpn.expires_at) : 'No expiry'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyCouponId === cpn.id}
                      onClick={() => void handleDeleteCoupon(cpn.id)}
                      className="h-8 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 inline-flex items-center gap-1 self-start sm:self-auto disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden={true} />
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: REMOTE PLUGINS (.install {url}) */}
      {subTab === 'plugins' && (
        <div className="space-y-4">
          <form onSubmit={handleInstallPlugin} className="awd-surface rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div>
              <h3 className="text-sm font-bold text-white">
                Built-in &amp; Hosted Plugin Installer (.install)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Install directly by ZxStudio slug (e.g. <code className="text-indigo-300">boostgrid</code>), a{' '}
                <code className="text-indigo-300">https://jahid.one/api/v1/plugins/catalog/...</code> URL, or any external <code className="text-indigo-300">https://</code> JSON manifest URL.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={pluginUrl}
                onChange={(e) => setPluginUrl(e.target.value)}
                placeholder="boostgrid  or  https://jahid.one/api/v1/plugins/catalog/boostgrid"
                className="flex-1 h-10 px-3 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="submit"
                disabled={installingPlugin}
                className="awd-btn-primary h-10 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {installingPlugin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden={true} />
                ) : (
                  <PackageCheck className="h-3.5 w-3.5" aria-hidden={true} />
                )}
                Install Plugin
              </button>
            </div>
          </form>

          {catalogPlugins.length > 0 && (
            <div className="awd-surface rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  ZxStudio Built-in Plugin Catalog ({catalogPlugins.length})
                </h3>
                <code className="text-[11px] font-mono text-indigo-300">
                  GET /api/v1/plugins/catalog
                </code>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 sm:p-5">
                {catalogPlugins.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-slate-950/60 border border-white/10 p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">{item.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-slate-200">
                          v{item.version}
                        </span>
                        <code className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-[10px] font-mono text-indigo-200">
                          {item.slug}
                        </code>
                      </div>
                      {item.description && (
                        <p className="text-[11px] text-slate-400 line-clamp-2">{item.description}</p>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono text-slate-500 truncate">
                        {item.manifest_url}
                      </span>
                      <button
                        type="button"
                        disabled={installingPlugin}
                        onClick={() => void installPluginFromPayload({ slug: item.slug })}
                        className="h-7 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-semibold text-white shrink-0 disabled:opacity-50"
                      >
                        {item.installed ? 'Reinstall' : 'Install'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="awd-surface rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Installed Plugins &amp; Templates ({plugins.length})
              </h3>
            </div>
            {plugins.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No remote plugins or templates installed yet.
              </div>
            ) : (
              <div className="divide-y divide-white/10">
                {plugins.map((plg) => (
                  <div
                    key={plg.id}
                    className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">{plg.name}</span>
                        <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-mono text-slate-200">
                          v{plg.version}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            plg.is_enabled
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-500/15 text-slate-400 border border-white/10'
                          }`}
                        >
                          {plg.is_enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                      {plg.manifest.description && (
                        <p className="text-xs text-slate-300">{plg.manifest.description}</p>
                      )}
                      <p className="text-[11px] font-mono text-slate-500 truncate">{plg.source_url}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyPluginId === plg.id}
                        onClick={() => void handleTogglePlugin(plg)}
                        className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Power className="h-3 w-3" aria-hidden={true} />
                        {plg.is_enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        disabled={busyPluginId === plg.id}
                        onClick={() => void handleUninstallPlugin(plg.id)}
                        className="h-8 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden={true} />
                        Uninstall
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: BOT API QUICK REFERENCE */}
      {subTab === 'docs' && (
        <div className="awd-surface rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">External Admin API Reference</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Ready-to-use endpoints for Python Telegram bots (aiogram / httpx) and automation scripts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText(apiQuickRefSnippet, 'api-docs')}
              className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
            >
              {copiedId === 'api-docs' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden={true} />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden={true} />
                  Copy Examples
                </>
              )}
            </button>
          </div>
          <pre className="p-4 rounded-xl bg-slate-950/90 border border-white/10 text-[11px] leading-relaxed font-mono text-indigo-100 overflow-x-auto">
            {apiQuickRefSnippet}
          </pre>
        </div>
      )}
    </div>
  );
}
