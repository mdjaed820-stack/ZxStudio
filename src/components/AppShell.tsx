import {
  GitBranch,
  Headphones,
  LayoutDashboard,
  LogIn,
  LogOut,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { isSafeBrandAssetUrl, type Buyer, type SystemSettings } from '../../lib/types';
import type { TranslationKey } from '../lib/banglaTranslator';
import { useI18n } from '../lib/i18n';
import { Live3DBackground } from './Live3DBackground';

export type RoutePath =
  | '/'
  | '/orders'
  | '/dashboard'
  | '/releases'
  | '/posters'
  | '/login'
  | '/signup'
  | '/admin'
  | '/admin/docs'
  | '/cf-accounts'
  | '/docs';

interface AppShellProps {
  route: RoutePath;
  isAdmin: boolean;
  settings: SystemSettings;
  currentUser: Buyer | null;
  onNavigate: (next: RoutePath) => void;
  onPrimaryAction: () => void;
  onOpenSupport: () => void;
  onSignOut: () => void;
  notice: { kind: 'success' | 'error' | 'info'; text: string } | null;
  onDismissNotice: () => void;
  children: ReactNode;
}

const PUBLIC_NAV_ITEMS: Array<{
  path: RoutePath;
  labelKey: TranslationKey;
  label: string;
  mobileLabel: string;
  icon: typeof Store;
}> = [
  { path: '/', labelKey: 'nav.catalog', label: 'Catalog', mobileLabel: 'Catalog', icon: Store },
  { path: '/orders', labelKey: 'nav.orders', label: 'Orders', mobileLabel: 'Orders', icon: LayoutDashboard },
  { path: '/releases', labelKey: 'nav.releases', label: 'Releases', mobileLabel: 'Releases', icon: GitBranch },
  { path: '/posters', labelKey: 'nav.posters', label: 'Posters', mobileLabel: 'Posters', icon: Sparkles },
];

const ADMIN_NAV_ITEM = {
  path: '/admin' as RoutePath,
  labelKey: 'nav.admin' as TranslationKey,
  label: 'Admin',
  mobileLabel: 'Admin',
  icon: ShieldCheck,
};

function isNavActive(route: RoutePath, itemPath: RoutePath): boolean {
  if (itemPath === '/admin') {
    return route === '/admin' || route === '/admin/docs' || route === '/cf-accounts';
  }
  if (itemPath === '/orders') {
    return route === '/orders' || route === '/dashboard';
  }
  return route === itemPath;
}

export function AppShell({
  route,
  isAdmin,
  settings,
  currentUser,
  onNavigate,
  onPrimaryAction,
  onOpenSupport,
  onSignOut,
  notice,
  onDismissNotice,
  children,
}: AppShellProps) {
  const { locale, setLocale, t } = useI18n();
  const navItems = isAdmin ? [...PUBLIC_NAV_ITEMS, ADMIN_NAV_ITEM] : PUBLIC_NAV_ITEMS;
  const brandName = settings.site_name || 'Auto Web Delivery';
  const brandTagline =
    settings.site_tagline ||
    t('nav.brandTaglineFallback', 'Fully Managed Hosting & Instant Custom Domains');
  const safeLogo = isSafeBrandAssetUrl(settings.logo_url) ? settings.logo_url : null;

  return (
    <div className="relative min-h-screen bg-transparent text-slate-100 flex flex-col isolate">
      {/* Real Pure-CSS GPU 3D Perspective Grid Floor, Orbital Rings & Multi-Face Wireframe Cubes */}
      <Live3DBackground />

      {/* Strict 3-zone Top Bar (clean & spacious on mobile, zero brand truncation) */}
      <header className="relative z-20 bg-[#070912]/88 backdrop-blur-md border-b border-white/[0.09] shadow-[inset_0_-1px_0_rgba(255,255,255,0.03)] md:sticky md:top-0 md:z-30">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-2 sm:gap-6">
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
              className="inline-flex items-center gap-2 font-display text-[15px] sm:text-[17px] font-bold tracking-tight text-white whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
            >
              {safeLogo ? (
                <img
                  src={safeLogo}
                  alt={brandName}
                  className="h-6 sm:h-7 max-w-[96px] sm:max-w-[120px] object-contain shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-cyan-400/35 bg-gradient-to-br from-indigo-500/30 via-violet-500/20 to-cyan-500/25 font-mono text-[11px] font-extrabold tracking-tighter text-cyan-200 shadow-[0_0_12px_rgba(99,102,241,0.3)] shrink-0"
                >
                  ZX
                </span>
              )}
              <span className="sm:hidden">
                {brandName.length > 12 ? 'ZxStudio' : brandName}
              </span>
              <span className="hidden sm:inline">{brandName}</span>
            </a>
            <span className="hidden lg:inline-flex items-center rounded-md border border-indigo-400/20 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-indigo-300/90 whitespace-nowrap shrink-0">
              {t('nav.byStudio', 'by ZxStudio')}
            </span>
          </div>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
            {navItems.map((item) => {
              const active = isNavActive(route, item.path);
              return (
                <a
                  key={item.path}
                  href={item.path}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(item.path);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-sm ${
                    active
                      ? 'text-white border-indigo-400'
                      : 'text-slate-400 border-transparent hover:text-slate-100 hover:border-white/20'
                  }`}
                >
                  {t(item.labelKey, item.label)}
                </a>
              );
            })}
            <button
              type="button"
              onClick={onOpenSupport}
              className="py-1.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 border-transparent text-slate-400 hover:text-indigo-200 hover:border-indigo-400/50 transition-colors inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-sm"
            >
              <Headphones className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              <span>{t('nav.support', 'Support')}</span>
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {/* Compact 1-tap EN/BN pill on mobile to prevent header crowding */}
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'bn' : 'en')}
              aria-label={t('nav.langSwitchLabel', 'Switch language (English / বাংলা)')}
              className="sm:hidden inline-flex items-center justify-center h-8 px-2.5 rounded-lg border border-white/[0.14] bg-white/[0.05] text-[11px] font-semibold text-slate-200 hover:bg-white/[0.1] transition-colors whitespace-nowrap"
            >
              {locale === 'en' ? 'EN · বাং' : 'বাংলা · EN'}
            </button>

            {/* Full 2-button Bangla / English Switcher on sm+ */}
            <div
              role="group"
              aria-label={t('nav.langSwitchLabel', 'Switch language (English / বাংলা)')}
              className="hidden sm:inline-flex items-center rounded-lg border border-white/[0.12] bg-white/[0.04] p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => setLocale('en')}
                aria-pressed={locale === 'en'}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  locale === 'en'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('bn')}
                aria-pressed={locale === 'bn'}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  locale === 'bn'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                বাংলা
              </button>
            </div>

            {currentUser ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] pl-2.5 pr-1 py-1 text-xs text-slate-200">
                <User className="h-3.5 w-3.5 text-indigo-300 shrink-0" aria-hidden="true" />
                <span className="max-w-[84px] sm:max-w-[110px] truncate font-medium">
                  {currentUser.full_name}
                </span>
                <button
                  type="button"
                  onClick={onSignOut}
                  aria-label={t('nav.signOut', 'Sign out')}
                  title={t('nav.signOut', 'Sign out')}
                  className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <a
                href="/login"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/login');
                }}
                aria-current={route === '/login' || route === '/signup' ? 'page' : undefined}
                className={`h-8 sm:h-auto px-3 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  route === '/login' || route === '/signup'
                    ? 'border-indigo-400/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-white/[0.14] bg-white/[0.05] hover:bg-white/[0.1] text-slate-100'
                }`}
              >
                <LogIn className="h-3.5 w-3.5 hidden sm:inline" aria-hidden="true" />
                <span>{t('nav.signIn', 'Sign In')}</span>
              </a>
            )}

            {/* Hide redundant New Order CTA on public mobile hero (Launch an App is directly below) */}
            <button
              type="button"
              onClick={onPrimaryAction}
              className={`${
                route === '/' ? 'hidden md:inline-flex' : 'inline-flex'
              } awd-btn-primary items-center justify-center px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white rounded-lg whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#06080F]`}
            >
              {t('nav.newOrder', 'New Order')}
            </button>
          </div>
        </div>
      </header>

      {/* Non-blocking status notification */}
      {notice && (
        <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
              notice.kind === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/30 text-emerald-200'
                : notice.kind === 'error'
                  ? 'bg-rose-950/90 border-rose-500/30 text-rose-200'
                  : 'bg-indigo-950/90 border-indigo-500/30 text-indigo-200'
            }`}
          >
            <p className="leading-snug">{notice.text}</p>
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label={t('nav.dismissNotice', 'Dismiss notification')}
              className="p-0.5 text-current opacity-75 hover:opacity-100 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current rounded"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main content viewport (no z-index stacking trap so fixed z-[100] modals render above the Dock) */}
      <main className="relative flex-1 bg-transparent max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-28 sm:py-6 md:py-10 md:pb-20">
        {children}

        {/* Subtle mobile footer above bottom nav with discreet Admin login link */}
        <div className="md:hidden mt-10 pt-5 border-t border-white/[0.07] flex items-center justify-between gap-3 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-2 min-w-0 truncate">
            {safeLogo && (
              <img
                src={safeLogo}
                alt={brandName}
                className="h-4 max-w-[64px] object-contain shrink-0"
              />
            )}
            <span className="truncate">
              {brandName} · <span className="text-indigo-300/80 font-medium">{t('nav.poweredBy', 'Powered by ZxStudio')}</span>
            </span>
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenSupport}
              className="text-indigo-300 hover:text-indigo-200 font-medium transition-colors"
            >
              {t('nav.support', 'Support')}
            </button>
            {!isAdmin && (
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/admin');
                }}
                className="text-slate-500 hover:text-slate-300 transition-colors shrink-0"
              >
                {t('nav.admin', 'Admin')}
              </a>
            )}
          </div>
        </div>
      </main>

      {/* Quiet desktop footer */}
      <footer className="relative z-10 hidden md:block border-t border-white/[0.08] bg-[#070912]/90">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2.5 min-w-0">
            {safeLogo && (
              <img
                src={safeLogo}
                alt={brandName}
                className="h-5 max-w-[96px] object-contain shrink-0"
              />
            )}
            <span className="truncate">
              {brandName} · {brandTagline}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="inline-flex items-center rounded-md border border-indigo-400/20 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300 shrink-0">
              {t('nav.poweredBy', 'Powered by ZxStudio')}
            </span>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <span>{t('nav.footerTrust', 'Enterprise-Grade Security · Automated SSL · 24/7 Cloud Uptime')}</span>
            <button
              type="button"
              onClick={onOpenSupport}
              className="text-indigo-300 hover:text-indigo-200 font-medium transition-colors inline-flex items-center gap-1"
            >
              <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('nav.support', 'Support')}</span>
            </button>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/admin');
              }}
              className="text-slate-500 hover:text-slate-200 transition-colors"
            >
              {t('nav.admin', 'Admin')}
            </a>
          </div>
        </div>
      </footer>

      {/* Floating macOS-style Bottom Dock */}
      <nav
        aria-label="Mobile navigation"
        className="zx-floating-dock md:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-40 mb-[env(safe-area-inset-bottom)] max-w-[calc(100vw-1.25rem)] rounded-2xl bg-[#0f1324]/75 border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.55),0_0_16px_rgba(99,102,241,0.18)] backdrop-blur-md px-2 py-1.5 transition-opacity duration-150"
      >
        <div className="flex items-center justify-center gap-1 sm:gap-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(route, item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => onNavigate(item.path)}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium whitespace-nowrap transition-transform duration-200 ease-out hover:-translate-y-1 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  isAdmin ? 'min-w-[52px] px-2 py-1.5' : 'min-w-[60px] px-2.5 py-1.5'
                } ${
                  active
                    ? 'bg-indigo-500/20 text-indigo-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_0_14px_rgba(99,102,241,0.28)]'
                    : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] transition-colors duration-200 ${
                    active ? 'text-indigo-300' : 'text-slate-400 group-hover:text-white'
                  }`}
                  aria-hidden="true"
                />
                <span className="leading-none tracking-tight">
                  {t(item.labelKey, item.mobileLabel)}
                </span>
                <span
                  aria-hidden="true"
                  className={`mt-0.5 h-1 w-1 rounded-full transition-all duration-200 ${
                    active
                      ? 'bg-indigo-400 opacity-100 shadow-[0_0_8px_rgba(129,140,248,0.95)]'
                      : 'bg-transparent opacity-0 scale-0'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
