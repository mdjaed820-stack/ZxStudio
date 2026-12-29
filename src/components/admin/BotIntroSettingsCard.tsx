import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  formatBotIntroMessage,
  isSafeIntroBannerUrl,
  isSafeTelegramButtonUrl,
  normalizeBotIdSlug,
  type BotIntroButton,
  type BotIntroConfig,
  type BotIntroParseMode,
  type SystemSettings,
} from '../../../lib/types';
import type { ActionResult, SaveBotIntroInput } from '../../lib/controlStore';

interface BotIntroSettingsCardProps {
  settings: SystemSettings;
  activeOrigin: string;
  onFetchBotIntro?: (botId?: string) => Promise<{
    ok: boolean;
    config?: BotIntroConfig;
    error?: string;
  }>;
  onSaveBotIntro?: (
    input: SaveBotIntroInput
  ) => Promise<ActionResult & { config?: BotIntroConfig }>;
}

const DEFAULT_WELCOME_TEMPLATE =
  'Welcome, <b>{user}</b>!\n\nYou are connected to <b>{bot_name}</b>. Use the buttons below to explore our channel, storefront, or reach support.';

const BUTTON_PRESETS: Array<{ label: string; url: string }> = [
  { label: 'Official Channel', url: 'https://t.me/yourchannel' },
  { label: 'Support', url: 'https://t.me/yoursupport' },
  { label: 'Website', url: 'https://yourdomain.com' },
];

function makeButtonId(): string {
  return `btn_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Safe plain-text preview renderer (strips Telegram HTML tags for display without using innerHTML).
 */
function stripTelegramTagsForPreview(text: string, parseMode: BotIntroParseMode): string {
  if (parseMode === 'HTML') {
    return text
      .replace(/<\/?(?:b|strong|i|em|u|ins|s|strike|del|code|pre|blockquote|tg-spoiler)>/gi, '')
      .replace(/<a\s+href="[^"]*">([\s\S]*?)<\/a>/gi, '$1');
  }
  if (parseMode === 'Markdown') {
    return text.replace(/\\([_*`[\]])/g, '$1');
  }
  return text;
}

export function BotIntroSettingsCard({
  settings,
  activeOrigin,
  onFetchBotIntro,
  onSaveBotIntro,
}: BotIntroSettingsCardProps) {
  const [botId, setBotId] = useState<string>(settings.bot_id || 'default');
  const [botName, setBotName] = useState<string>(settings.bot_name || settings.site_name || '');
  const [botTagline, setBotTagline] = useState<string>(
    settings.bot_tagline || settings.site_tagline || ''
  );
  const [welcomeMessage, setWelcomeMessage] = useState<string>(
    settings.bot_welcome_message || DEFAULT_WELCOME_TEMPLATE
  );
  const [parseMode, setParseMode] = useState<BotIntroParseMode>(
    settings.bot_parse_mode || 'HTML'
  );
  const [bannerUrl, setBannerUrl] = useState<string>(settings.bot_intro_banner_url || '');
  const [bannerPreviewState, setBannerPreviewState] = useState<'idle' | 'loaded' | 'error'>('idle');
  const [buttons, setButtons] = useState<BotIntroButton[]>(
    Array.isArray(settings.bot_intro_buttons)
      ? settings.bot_intro_buttons.map((b, idx) => ({
          id: b.id || `btn_${idx + 1}`,
          label: b.label,
          url: b.url,
        }))
      : []
  );

  // Encrypted Telegram Bot API credentials (never prefilled from server)
  const [botTokenInput, setBotTokenInput] = useState('');
  const [clearBotToken, setClearBotToken] = useState(false);
  const [botTokenConfigured, setBotTokenConfigured] = useState(
    Boolean(settings.bot_token_configured)
  );
  const [botTokenHint, setBotTokenHint] = useState<string | null>(
    settings.bot_token_hint ?? null
  );

  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [clearWebhookSecret, setClearWebhookSecret] = useState(false);
  const [webhookSecretConfigured, setWebhookSecretConfigured] = useState(
    Boolean(settings.bot_webhook_secret_configured)
  );
  const [webhookSecretHint, setWebhookSecretHint] = useState<string | null>(
    settings.bot_webhook_secret_hint ?? null
  );

  const [webhookUrlOverride, setWebhookUrlOverride] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setBotId(settings.bot_id || 'default');
    setBotName(settings.bot_name || settings.site_name || '');
    setBotTagline(settings.bot_tagline || settings.site_tagline || '');
    setWelcomeMessage(settings.bot_welcome_message || DEFAULT_WELCOME_TEMPLATE);
    setParseMode(settings.bot_parse_mode || 'HTML');
    setBannerUrl(settings.bot_intro_banner_url || '');
    setButtons(
      Array.isArray(settings.bot_intro_buttons)
        ? settings.bot_intro_buttons.map((b, idx) => ({
            id: b.id || `btn_${idx + 1}`,
            label: b.label,
            url: b.url,
          }))
        : []
    );
    setBotTokenConfigured(Boolean(settings.bot_token_configured));
    setBotTokenHint(settings.bot_token_hint ?? null);
    setWebhookSecretConfigured(Boolean(settings.bot_webhook_secret_configured));
    setWebhookSecretHint(settings.bot_webhook_secret_hint ?? null);
  }, [settings]);

  useEffect(() => {
    if (!onFetchBotIntro) return;
    let active = true;
    setLoading(true);
    void onFetchBotIntro('default')
      .then((res) => {
        if (!active || !res.ok || !res.config) return;
        const cfg = res.config;
        setBotId(cfg.bot_id || 'default');
        if (cfg.bot_name) setBotName(cfg.bot_name);
        if (cfg.bot_tagline) setBotTagline(cfg.bot_tagline);
        if (cfg.welcome_message) setWelcomeMessage(cfg.welcome_message);
        setParseMode(cfg.parse_mode || 'HTML');
        setBannerUrl(cfg.banner_image_url || '');
        setButtons(
          Array.isArray(cfg.inline_buttons)
            ? cfg.inline_buttons.map((b, idx) => ({
                id: b.id || `btn_${idx + 1}`,
                label: b.label,
                url: b.url,
              }))
            : []
        );
        setBotTokenConfigured(Boolean(cfg.bot_token_configured));
        setBotTokenHint(cfg.bot_token_hint ?? null);
        setWebhookSecretConfigured(Boolean(cfg.webhook_secret_configured));
        setWebhookSecretHint(cfg.webhook_secret_hint ?? null);
        if (cfg.webhook_url) {
          setWebhookUrlOverride(cfg.webhook_url);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onFetchBotIntro]);

  useEffect(() => {
    setBannerPreviewState('idle');
  }, [bannerUrl]);

  const normalizedBotId = normalizeBotIdSlug(botId);
  const webhookEndpoint =
    webhookUrlOverride && normalizedBotId === normalizeBotIdSlug(settings.bot_id || 'default')
      ? webhookUrlOverride
      : `${activeOrigin || 'https://yourdomain.com'}/api/webhook/telegram/${encodeURIComponent(normalizedBotId)}`;

  const trimmedBanner = bannerUrl.trim();
  const bannerUrlValid = !trimmedBanner || isSafeIntroBannerUrl(trimmedBanner);

  const insertPlaceholder = (token: '{user}' | '{group}' | '{bot_name}') => {
    setWelcomeMessage((prev) => {
      const sep = prev.length > 0 && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : '';
      return `${prev}${sep}${token}`;
    });
  };

  const addButton = (preset?: { label: string; url: string }) => {
    if (buttons.length >= 8) {
      setFeedback({ kind: 'error', text: 'Maximum of 8 inline buttons reached.' });
      return;
    }
    setFeedback(null);
    setButtons((prev) => [
      ...prev,
      {
        id: makeButtonId(),
        label: preset?.label ?? '',
        url: preset?.url ?? 'https://',
      },
    ]);
  };

  const updateButton = (id: string, field: 'label' | 'url', value: string) => {
    setButtons((prev) =>
      prev.map((btn) => (btn.id === id ? { ...btn, [field]: value } : btn))
    );
  };

  const removeButton = (id: string) => {
    setButtons((prev) => prev.filter((btn) => btn.id !== id));
  };

  const copyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookEndpoint);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cleanName = botName.trim();
    const cleanTagline = botTagline.trim();
    const cleanWelcome = welcomeMessage.trim();
    const cleanBanner = bannerUrl.trim();

    if (!cleanName) {
      setFeedback({ kind: 'error', text: 'Bot Name is required.' });
      return;
    }
    if (!cleanWelcome) {
      setFeedback({ kind: 'error', text: 'Welcome / Start (/start) Message cannot be empty.' });
      return;
    }
    if (cleanBanner && !isSafeIntroBannerUrl(cleanBanner)) {
      setFeedback({
        kind: 'error',
        text: 'Intro Banner Image URL must be a valid public https:// URL.',
      });
      return;
    }

    const sanitizedButtons: BotIntroButton[] = [];
    for (let i = 0; i < buttons.length; i++) {
      const label = buttons[i].label.trim();
      const url = buttons[i].url.trim();
      if (!label) {
        setFeedback({ kind: 'error', text: `Inline button #${i + 1} needs a label.` });
        return;
      }
      if (!isSafeTelegramButtonUrl(url)) {
        setFeedback({
          kind: 'error',
          text: `Button "${label}" must have a valid public https://, http://, or tg:// URL.`,
        });
        return;
      }
      sanitizedButtons.push({
        id: buttons[i].id || `btn_${i + 1}`,
        label,
        url,
      });
    }

    if (!onSaveBotIntro) {
      setFeedback({ kind: 'error', text: 'Custom Introduction save handler is unavailable.' });
      return;
    }

    setSaving(true);
    try {
      const res = await onSaveBotIntro({
        bot_id: normalizedBotId,
        bot_name: cleanName,
        bot_tagline: cleanTagline,
        welcome_message: cleanWelcome,
        parse_mode: parseMode,
        banner_image_url: cleanBanner,
        inline_buttons: sanitizedButtons,
        bot_token: botTokenInput.trim() || undefined,
        clear_bot_token: clearBotToken,
        webhook_secret: webhookSecretInput.trim() || undefined,
        clear_webhook_secret: clearWebhookSecret,
      });

      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.message });
        return;
      }

      if (res.config) {
        setBotId(res.config.bot_id);
        setBotName(res.config.bot_name);
        setBotTagline(res.config.bot_tagline);
        setWelcomeMessage(res.config.welcome_message);
        setParseMode(res.config.parse_mode);
        setBannerUrl(res.config.banner_image_url);
        setButtons(res.config.inline_buttons);
        setBotTokenConfigured(res.config.bot_token_configured);
        setBotTokenHint(res.config.bot_token_hint);
        setWebhookSecretConfigured(res.config.webhook_secret_configured);
        setWebhookSecretHint(res.config.webhook_secret_hint);
        if (res.config.webhook_url) {
          setWebhookUrlOverride(res.config.webhook_url);
        }
      }

      setBotTokenInput('');
      setClearBotToken(false);
      setWebhookSecretInput('');
      setClearWebhookSecret(false);
      setFeedback({
        kind: 'success',
        text: res.message || 'Custom Introduction saved and Worker cache invalidated.',
      });
    } finally {
      setSaving(false);
    }
  };

  const previewText = stripTelegramTagsForPreview(
    formatBotIntroMessage(
      welcomeMessage || DEFAULT_WELCOME_TEMPLATE,
      {
        user: 'Alex',
        group: 'VIP Resellers',
        bot_name: botName.trim() || settings.site_name || 'ZxStudio Bot',
      },
      parseMode
    ),
    parseMode
  );

  const previewButtons = buttons.filter(
    (b) => b.label.trim().length > 0 && isSafeTelegramButtonUrl(b.url)
  );

  return (
    <form
      id="custom-introduction-settings"
      onSubmit={handleSubmit}
      className="rounded-2xl bg-[#0b0c12] border border-white/[0.1] p-5 sm:p-6 space-y-6 shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Bot className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              Custom Introduction &amp; Telegram Bot Branding
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/25 bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              90s Edge Cache
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Syncing…
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Customize the bot identity shown in your dashboard header/overview and the automated <code className="font-mono text-indigo-300">/start</code> DM welcome banner, message, and inline buttons.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-60"
        >
          {saving ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Saving…
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save Introduction
            </>
          )}
        </button>
      </div>

      {/* Bot Name, Tagline & Bot ID */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor="intro-bot-name" className="block text-xs font-medium text-slate-300 mb-1">
            Bot Name <span className="text-rose-400">*</span>
          </label>
          <input
            id="intro-bot-name"
            required
            maxLength={80}
            value={botName}
            onChange={(e) => setBotName(e.target.value)}
            placeholder="ZxStudio Concierge Bot"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Displayed in dashboard header, overview &amp; <code className="font-mono text-slate-400">{'{bot_name}'}</code>.
          </p>
        </div>

        <div>
          <label htmlFor="intro-bot-tagline" className="block text-xs font-medium text-slate-300 mb-1">
            Bot Tagline
          </label>
          <input
            id="intro-bot-tagline"
            maxLength={140}
            value={botTagline}
            onChange={(e) => setBotTagline(e.target.value)}
            placeholder="Instant Telegram storefronts & automated delivery"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Shown beneath your brand title in the admin overview.
          </p>
        </div>

        <div>
          <label htmlFor="intro-bot-id" className="block text-xs font-medium text-slate-300 mb-1">
            Webhook Bot ID Slug
          </label>
          <input
            id="intro-bot-id"
            maxLength={64}
            value={botId}
            onChange={(e) => setBotId(e.target.value)}
            placeholder="default"
            autoComplete="off"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Route slug for <code className="font-mono text-slate-400">/api/webhook/telegram/:botId</code>.
          </p>
        </div>
      </div>

      {/* Main 2-Column Editor + Live Telegram DM Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,0.95fr)] gap-5">
        <div className="space-y-5">
          {/* Welcome / Start (/start) Message */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="intro-welcome-msg" className="text-xs font-medium text-slate-300">
                Welcome / Start (<code className="font-mono text-indigo-300">/start</code>) Message{' '}
                <span className="text-rose-400">*</span>
              </label>

              <div className="flex items-center gap-1.5">
                <label htmlFor="intro-parse-mode" className="text-[11px] text-slate-400">
                  Format:
                </label>
                <select
                  id="intro-parse-mode"
                  value={parseMode}
                  onChange={(e) => setParseMode(e.target.value as BotIntroParseMode)}
                  className="h-7 px-2 rounded-md bg-[#06070c] border border-white/[0.12] text-[11px] font-medium text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="HTML">HTML</option>
                  <option value="Markdown">Markdown</option>
                  <option value="plain">Plain Text</option>
                </select>
              </div>
            </div>

            <textarea
              id="intro-welcome-msg"
              rows={5}
              maxLength={4096}
              required
              value={welcomeMessage}
              onChange={(e) => setWelcomeMessage(e.target.value)}
              placeholder="Welcome, <b>{user}</b>! Thanks for starting <b>{bot_name}</b>..."
              className="w-full p-3 rounded-xl bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Insert variable:</span>
                {(['{user}', '{group}', '{bot_name}'] as const).map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertPlaceholder(token)}
                    className="h-6 px-2 rounded-md border border-indigo-400/25 bg-indigo-500/10 hover:bg-indigo-500/20 text-[11px] font-mono text-indigo-200 transition-colors"
                  >
                    + {token}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {welcomeMessage.length} / {trimmedBanner ? 1024 : 4096} chars
              </span>
            </div>
          </div>

          {/* Intro Banner Image URL */}
          <div className="space-y-2">
            <label htmlFor="intro-banner-url" className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Intro Banner Image URL (Optional)
            </label>
            <input
              id="intro-banner-url"
              type="url"
              value={bannerUrl}
              onChange={(e) => setBannerUrl(e.target.value)}
              placeholder="https://cdn.yourdomain.com/bot-welcome-banner.png"
              className={`w-full h-10 px-3 rounded-lg bg-[#06070c] border text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                !bannerUrlValid ? 'border-rose-500/60' : 'border-white/[0.12]'
              }`}
            />
            {!bannerUrlValid && (
              <p role="alert" className="text-[11px] text-rose-300">
                Enter a valid public <code className="font-mono">https://</code> image URL (or leave blank for text-only welcome).
              </p>
            )}
          </div>

          {/* Inline Buttons Builder */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                  Inline Buttons ({buttons.length}/8)
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Attach clickable Telegram inline keyboard buttons beneath your <code className="font-mono text-slate-300">/start</code> message.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {BUTTON_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={buttons.length >= 8}
                    onClick={() => addButton(preset)}
                    className="h-7 px-2.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 text-[11px] font-medium text-slate-200 transition-colors"
                  >
                    + {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={buttons.length >= 8}
                  onClick={() => addButton()}
                  className="h-7 px-2.5 rounded-md border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-40 text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Add Button
                </button>
              </div>
            </div>

            {buttons.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#06070c] px-4 py-4 text-center text-xs text-slate-500">
                No inline buttons added yet. Use the quick presets above or click <span className="text-indigo-300">Add Button</span>.
              </div>
            ) : (
              <div className="space-y-2">
                {buttons.map((btn, idx) => {
                  const rowId = btn.id || `btn_${idx}`;
                  const urlInvalid =
                    btn.url.trim().length > 0 &&
                    btn.url.trim() !== 'https://' &&
                    !isSafeTelegramButtonUrl(btn.url);
                  return (
                    <div
                      key={rowId}
                      className="grid grid-cols-1 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)_auto] gap-2 items-start rounded-xl bg-[#06070c] border border-white/[0.08] p-2.5"
                    >
                      <input
                        aria-label={`Button ${idx + 1} label`}
                        maxLength={64}
                        value={btn.label}
                        onChange={(e) => updateButton(rowId, 'label', e.target.value)}
                        placeholder="Label (e.g. Channel)"
                        className="w-full h-9 px-2.5 rounded-lg bg-[#0b0c12] border border-white/[0.1] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <div className="space-y-1">
                        <input
                          aria-label={`Button ${idx + 1} URL`}
                          type="url"
                          value={btn.url}
                          onChange={(e) => updateButton(rowId, 'url', e.target.value)}
                          placeholder="https://t.me/yourchannel"
                          className={`w-full h-9 px-2.5 rounded-lg bg-[#0b0c12] border text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                            urlInvalid ? 'border-rose-500/60' : 'border-white/[0.1]'
                          }`}
                        />
                        {urlInvalid && (
                          <p className="text-[10px] text-rose-300">
                            Must be a valid public https:// or tg:// URL.
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeButton(rowId)}
                        aria-label={`Remove button ${btn.label || idx + 1}`}
                        className="h-9 px-2.5 rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 inline-flex items-center justify-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Live Telegram DM Preview Column */}
        <div className="rounded-xl bg-[#06070c] border border-white/[0.08] p-4 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
                  <Bot className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {botName.trim() || settings.site_name || 'Your Bot Name'}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {botTagline.trim() || 'Telegram DM /start live preview'}
                  </div>
                </div>
              </div>
              <span className="text-[10px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded shrink-0">
                /start DM
              </span>
            </div>

            {/* Simulated Bot Bubble */}
            <div className="rounded-xl bg-[#11131d] border border-white/[0.08] overflow-hidden">
              {trimmedBanner && bannerUrlValid && (
                <div className="relative bg-[#07080d] border-b border-white/[0.07] min-h-[120px] flex items-center justify-center overflow-hidden">
                  {bannerPreviewState !== 'error' ? (
                    <img
                      src={trimmedBanner}
                      alt="Intro banner preview"
                      loading="lazy"
                      decoding="async"
                      onLoad={() => setBannerPreviewState('loaded')}
                      onError={() => setBannerPreviewState('error')}
                      className="w-full max-h-44 object-cover"
                    />
                  ) : (
                    <div className="p-4 text-center space-y-1">
                      <AlertTriangle className="h-4 w-4 text-amber-400 mx-auto" aria-hidden="true" />
                      <p className="text-[11px] text-amber-200">
                        Preview image failed to load — verify the URL is publicly accessible.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="p-3.5 text-xs text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                {previewText}
              </div>
            </div>

            {/* Simulated Telegram Inline Keyboard */}
            {previewButtons.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5">
                {previewButtons.map((btn, idx) => (
                  <a
                    key={btn.id || `prev_${idx}`}
                    href={btn.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`h-8 px-2.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/25 text-[11px] font-medium text-indigo-100 inline-flex items-center justify-center gap-1.5 truncate transition-colors ${
                      previewButtons.length % 2 === 1 && idx === previewButtons.length - 1
                        ? 'col-span-2'
                        : ''
                    }`}
                  >
                    <span className="truncate">{btn.label}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                  </a>
                ))}
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed border-t border-white/[0.06] pt-3">
            Preview interpolates <code className="font-mono text-slate-400">{'{user}'}</code> → Alex,{' '}
            <code className="font-mono text-slate-400">{'{group}'}</code> → VIP Resellers, and{' '}
            <code className="font-mono text-slate-400">{'{bot_name}'}</code> live.
          </p>
        </div>
      </div>

      {/* Telegram Webhook Endpoint & Encrypted Credentials */}
      <div className="pt-4 border-t border-white/[0.08] space-y-4">
        <div className="rounded-xl bg-[#06070c] border border-indigo-400/20 p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-indigo-200">
              Telegram Webhook Endpoint (set via Telegram <code className="font-mono">setWebhook</code>)
            </span>
            <button
              type="button"
              onClick={() => void copyWebhookUrl()}
              className="h-7 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5"
            >
              {copiedWebhook ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  Copy Webhook URL
                </>
              )}
            </button>
          </div>
          <code className="block rounded-lg bg-[#040508] border border-white/[0.08] px-3 py-2 font-mono text-xs text-indigo-300 overflow-x-auto select-all">
            {webhookEndpoint}
          </code>
          <p className="text-[11px] text-slate-400">
            Reads from D1 are cached in Worker memory for 90 seconds and invalidated immediately whenever you click <strong className="text-slate-200">Save Introduction</strong>.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="intro-bot-token" className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Telegram Bot Token (Encrypted)
              </label>
              {!clearBotToken && botTokenConfigured && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Configured {botTokenHint ?? '••••'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClearBotToken(true);
                      setBotTokenInput('');
                    }}
                    className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            <input
              id="intro-bot-token"
              type="password"
              value={botTokenInput}
              onChange={(e) => {
                setBotTokenInput(e.target.value);
                if (clearBotToken) setClearBotToken(false);
              }}
              placeholder={
                !clearBotToken && botTokenConfigured
                  ? 'Leave blank to keep saved token, or paste new BotFather token'
                  : '123456789:AAH...'
              }
              autoComplete="new-password"
              className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="intro-webhook-secret" className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Webhook Secret Token (Optional)
              </label>
              {!clearWebhookSecret && webhookSecretConfigured && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Configured {webhookSecretHint ?? '••••'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClearWebhookSecret(true);
                      setWebhookSecretInput('');
                    }}
                    className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            <input
              id="intro-webhook-secret"
              type="password"
              value={webhookSecretInput}
              onChange={(e) => {
                setWebhookSecretInput(e.target.value);
                if (clearWebhookSecret) setClearWebhookSecret(false);
              }}
              placeholder={
                !clearWebhookSecret && webhookSecretConfigured
                  ? 'Leave blank to keep saved secret, or paste new secret'
                  : 'Matches X-Telegram-Bot-Api-Secret-Token'
              }
              autoComplete="new-password"
              className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </div>

      {/* Inline Validation / Success Feedback */}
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
