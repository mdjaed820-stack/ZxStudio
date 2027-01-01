import {
  ArrowRight,
  Chrome,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { isSafeBrandAssetUrl, type Buyer, type SystemSettings } from '../../lib/types';
import type { ActionResult } from '../lib/controlStore';
import { useI18n } from '../lib/i18n';
import { ScrollReveal } from './ScrollReveal';

interface LoginViewProps {
  initialMode?: 'login' | 'signup';
  settings: SystemSettings;
  onEmailSignIn: (input: { email: string; password: string }) => Promise<ActionResult>;
  onEmailSignUp: (input: { full_name: string; email: string; password: string }) => Promise<ActionResult>;
  onGoogleLogin: (profile?: Buyer) => ActionResult;
  onAuthSuccess: () => void;
  onSwitchMode?: (mode: 'login' | 'signup') => void;
}

export function LoginView({
  initialMode = 'login',
  settings,
  onEmailSignIn,
  onEmailSignUp,
  onGoogleLogin,
  onAuthSuccess,
  onSwitchMode,
}: LoginViewProps) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
  }, [initialMode]);

  const brandName = settings.site_name || 'Auto Web Delivery';
  const brandTagline =
    locale === 'bn'
      ? t('nav.brandTaglineFallback', 'Managed Web Apps & Instant Custom Domains')
      : settings.site_tagline ||
        t('nav.brandTaglineFallback', 'Managed Web Apps & Instant Custom Domains');
  const safeLogo = isSafeBrandAssetUrl(settings.logo_url) ? settings.logo_url : null;

  const toggleMode = (next: 'login' | 'signup') => {
    setMode(next);
    setError(null);
    onSwitchMode?.(next);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'signup'
          ? await onEmailSignUp({ full_name: fullName, email, password })
          : await onEmailSignIn({ email, password });

      if (!res.ok) {
        setError(res.message);
        return;
      }
      onAuthSuccess();
    } finally {
      setSubmitting(false);
    }
  };

  const handleContinueWithGoogle = async () => {
    if (!settings.google_login_enabled || googleLoading) return;
    setError(null);
    setGoogleLoading(true);

    try {
      const resp = await fetch('/api/auth/google?mode=json', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });

      const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.includes('application/json')) {
        setError('Google sign-in is not available right now. Please sign in with email and password.');
        return;
      }

      const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok || !data.url || !data.url.startsWith('https://accounts.google.com/')) {
        setError(data.error ?? 'Google sign-in is not configured yet. Please use email and password.');
        return;
      }

      const popup = window.open(
        data.url,
        'google_oauth_login',
        'width=520,height=640,noopener=no'
      );
      if (!popup) {
        window.location.href = data.url;
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const onMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin) return;
          if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
            cleanup();
            resolve();
          } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
            cleanup();
            reject(new Error('Google sign-in was cancelled.'));
          }
        };
        const pollClosed = window.setInterval(() => {
          if (popup.closed) {
            cleanup();
            reject(new Error('Google sign-in window closed before completing.'));
          }
        }, 500);
        const cleanup = () => {
          window.removeEventListener('message', onMessage);
          window.clearInterval(pollClosed);
        };
        window.addEventListener('message', onMessage);
      });

      const meRes = await fetch('/api/auth/me', { credentials: 'include' });
      if (meRes.ok) {
        const meData = (await meRes.json()) as { user?: Buyer | null };
        if (meData.user) {
          const res = onGoogleLogin(meData.user);
          if (res.ok) {
            onAuthSuccess();
            return;
          }
        }
      }
      setError('Unable to verify your Google session. Please try again.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google sign-in failed. Please try email and password.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-4 sm:py-10">
      <ScrollReveal immediate>
        <section
          aria-labelledby="auth-card-title"
          className="awd-surface rounded-2xl p-6 sm:p-8 space-y-6"
        >
          {/* Brand Header */}
          <div className="text-center space-y-3">
            {safeLogo ? (
              <div className="mx-auto flex items-center justify-center">
                <img
                  src={safeLogo}
                  alt={brandName}
                  className="h-11 max-w-[200px] object-contain"
                />
              </div>
            ) : (
              <div className="mx-auto h-11 w-11 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300 font-display font-bold text-lg">
                {brandName.slice(0, 1).toUpperCase()}
              </div>
            )}

            <div>
              <h1 id="auth-card-title" className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                {mode === 'login'
                  ? t('auth.signInToBrand', 'Sign in to {brand}', { brand: brandName })
                  : t('auth.createBrandAccount', 'Create your {brand} account', { brand: brandName })}
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-400">{brandTagline}</p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => toggleMode('login')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'login'
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t('auth.signInTab', 'Sign In')}
            </button>
            <button
              type="button"
              onClick={() => toggleMode('signup')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'signup'
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t('auth.signUpTab', 'Sign Up')}
            </button>
          </div>

          {/* Google OAuth 2.0 Button */}
          {settings.google_login_enabled && (
            <div className="space-y-4">
              <button
                type="button"
                disabled={googleLoading}
                onClick={handleContinueWithGoogle}
                className="awd-press w-full h-11 px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-sm inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors disabled:opacity-60"
              >
                {googleLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
                    {t('auth.connectingGoogle', 'Connecting to Google…')}
                  </>
                ) : (
                  <>
                    <Chrome className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
                    {t('auth.continueGoogle', 'Continue with Google')}
                  </>
                )}
              </button>

              <div className="relative flex items-center justify-center">
                <span className="h-px w-full bg-white/[0.08]" aria-hidden="true" />
                <span className="px-3 text-[11px] uppercase tracking-[0.12em] text-slate-500 bg-[#0B0F1A] shrink-0">
                  {t('auth.orEmail', 'or with email')}
                </span>
                <span className="h-px w-full bg-white/[0.08]" aria-hidden="true" />
              </div>
            </div>
          )}

          {/* Email / Password Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-fullname" className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('auth.fullName', 'Full name')}
                </label>
                <div className="relative">
                  <User
                    className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Rafiq Hasan"
                    autoComplete="name"
                    className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#080A10] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('auth.email', 'Email address')}
              </label>
              <div className="relative">
                <Mail
                  className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="you@yourdomain.com"
                  autoComplete="email"
                  className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#080A10] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('auth.password', 'Password')}
              </label>
              <div className="relative">
                <Lock
                  className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="••••••••"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#080A10] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            {error && (
              <p
                role="alert"
                className="text-xs font-medium text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="awd-btn-primary w-full h-11 px-4 rounded-xl text-sm font-medium text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  {mode === 'login'
                    ? t('auth.signingIn', 'Signing in…')
                    : t('auth.creatingAccount', 'Creating account…')}
                </>
              ) : (
                <>
                  {mode === 'login'
                    ? t('auth.signInTab', 'Sign In')
                    : t('auth.createAccount', 'Create Account')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </form>

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
            {t('auth.protectedAccess', 'Protected account access · Instant dashboard sync')}
          </p>
        </section>
      </ScrollReveal>
    </div>
  );
}
