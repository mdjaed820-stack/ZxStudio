import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { isSafeBrandAssetUrl, type SystemSettings } from '../../lib/types';

interface AdminLoginViewProps {
  settings: SystemSettings;
  setupRequired: boolean;
  isLiveBackend: boolean;
  initialError?: string | null;
  onLoginSuccess: () => void;
  onReturnStore: () => void;
}

const PREVIEW_ADMIN_HASH_KEY = 'awd_preview_admin_hash_v1';

async function hashPreviewPassword(password: string, saltHex?: string): Promise<string> {
  const saltBytes = saltHex
    ? new Uint8Array(
        saltHex.match(/.{2}/g)?.map((byte) => parseInt(byte, 16)) ?? []
      )
    : crypto.getRandomValues(new Uint8Array(16));
  const resolvedSaltHex = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256
  );
  const hashHex = Array.from(new Uint8Array(derived), (b) => b.toString(16).padStart(2, '0')).join('');
  return `pbkdf2$${resolvedSaltHex}$${hashHex}`;
}

async function verifyPreviewPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const computed = await hashPreviewPassword(password, parts[1]);
  if (computed.length !== stored.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ stored.charCodeAt(i);
  }
  return diff === 0;
}

export function AdminLoginView({
  settings,
  setupRequired,
  isLiveBackend,
  initialError = null,
  onLoginSuccess,
  onReturnStore,
}: AdminLoginViewProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [isSetupMode, setIsSetupMode] = useState<boolean>(() => {
    if (isLiveBackend) return setupRequired;
    if (setupRequired) return true;
    try {
      return !localStorage.getItem(PREVIEW_ADMIN_HASH_KEY);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (isLiveBackend) {
      setIsSetupMode(setupRequired);
    }
  }, [isLiveBackend, setupRequired]);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  const brandName = settings.site_name || 'Auto Web Delivery';
  const safeLogo = isSafeBrandAssetUrl(settings.logo_url) ? settings.logo_url : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!password || password.length < 4) {
      setError('Enter your admin password.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 8) {
        setError('Choose a strong admin password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      const endpoint = isSetupMode ? '/api/admin/claim' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          password,
          setup: isSetupMode || undefined,
        }),
      });

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('application/json')) {
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          authenticated?: boolean;
          error?: string;
          setup_required?: boolean;
          already_claimed?: boolean;
        };
        if (res.ok && (data.ok || data.authenticated)) {
          setPassword('');
          setConfirmPassword('');
          onLoginSuccess();
          return;
        }
        if (data.already_claimed) {
          setIsSetupMode(false);
          setConfirmPassword('');
          setError(data.error ?? 'Admin password was already claimed. Please sign in.');
          return;
        }
        if (data.setup_required) {
          setIsSetupMode(true);
          setError(
            data.error ?? 'First-time setup: create your admin password to lock and access this panel.'
          );
          return;
        }
        setError(data.error ?? `Authentication failed (HTTP ${res.status}).`);
        return;
      }

      // If connected to a live Worker backend or the server threw a 5xx/4xx error,
      // surface the exact server error instead of silently falling back or looping.
      if (isLiveBackend || res.status >= 500 || (res.status >= 400 && res.status !== 404)) {
        const rawText = (await res.text().catch(() => '')).trim();
        const snippet = rawText ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 220) : '';
        setError(
          snippet
            ? `Server error (${res.status}): ${snippet}`
            : `Server error (${res.status}). Check Cloudflare Worker & D1 logs.`
        );
        return;
      }

      // Local browser-only static Vite preview fallback (only when no Worker backend is attached)
      let storedHash: string | null = null;
      try {
        storedHash = localStorage.getItem(PREVIEW_ADMIN_HASH_KEY);
      } catch {
        storedHash = null;
      }

      if (!storedHash) {
        if (!isSetupMode) {
          setIsSetupMode(true);
          setError('Set an admin password (8+ chars) to claim this preview panel.');
          return;
        }
        const hashed = await hashPreviewPassword(password);
        try {
          localStorage.setItem(PREVIEW_ADMIN_HASH_KEY, hashed);
        } catch {
          // Ignore quota issues
        }
        setPassword('');
        setConfirmPassword('');
        onLoginSuccess();
        return;
      }

      const ok = await verifyPreviewPassword(password, storedHash);
      if (!ok) {
        setError('Invalid admin password.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      onLoginSuccess();
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Network error.';
      setError(`Unable to reach authentication service: ${detail}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="admin-login-heading"
      className="max-w-md mx-auto my-8 sm:my-14"
    >
      <div className="awd-surface rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-3">
          <div className="mx-auto flex items-center justify-center">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={brandName}
                className="h-9 max-w-[160px] object-contain"
              />
            ) : (
              <div className="h-12 w-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-[0_0_24px_rgba(99,102,241,0.2)]">
                <ShieldCheck className="h-6 w-6" aria-hidden="true" />
              </div>
            )}
          </div>
          <div className="space-y-1">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-indigo-300">
              {isSetupMode ? 'First-Run Admin Setup' : 'Restricted Control Plane'}
            </p>
            <h1 id="admin-login-heading" className="text-xl sm:text-2xl font-bold text-white">
              {isSetupMode ? 'Claim Admin Access' : 'Admin Sign In'}
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isSetupMode
                ? `Create a secure admin password for ${brandName}. In production, your server ADMIN_API_SECRET takes precedence automatically.`
                : `Enter your administrator password to unlock ${brandName} operations, pool management, and settings.`}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-login-password"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              {isSetupMode ? 'Create Admin Password (min 8 chars)' : 'Admin Password'}
            </label>
            <div className="relative">
              <KeyRound
                className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="admin-login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={isSetupMode ? 'Enter a strong password' : 'Enter admin password'}
                className="w-full h-11 pl-10 pr-11 rounded-xl bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-200"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {isSetupMode && (
            <div>
              <label
                htmlFor="admin-login-confirm"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Confirm Admin Password
              </label>
              <div className="relative">
                <Lock
                  className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="admin-login-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Re-enter admin password"
                  className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-xl px-3.5 py-2.5"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="awd-btn-primary w-full h-11 px-4 rounded-xl text-sm font-medium text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            {busy
              ? 'Verifying…'
              : isSetupMode
                ? 'Save Password & Enter Admin'
                : 'Sign In to Admin Panel'}
          </button>
        </form>

        <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={onReturnStore}
            className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-200 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Storefront
          </button>
          <span className="text-[11px] text-slate-500">Signed HttpOnly Session</span>
        </div>
      </div>
    </section>
  );
}
