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
    <div className="relative min-h-screen bg-[#040508] text-slate-100 flex flex-col isolate">
      {/* Multi-layered Obsidian Atmospheric Background (GPU compositor-only) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#040508]"
      >
        <div className="awd-dome-light absolute inset-0" />
        <div className="awd-bg-grid absolute -inset-16 opacity-90" />
        <div className="awd-orb-a absolute -top-44 -left-36 h-[560px] w-[560px] rounded-full blur-3xl" />
        <div className="awd-orb-b absolute top-[35%] -right-44 h-[540px] w-[540px] rounded-full blur-3xl" />
        <div className="awd-grain absolute inset-0" />
        <div className="awd-top-beam absolute top-0 left-1/4 h-px w-1/2" />
      </div>

      {/* Strict 3-zone Top Bar (static on mobile so fixed height stays under 15% cap) */}
      <header className="bg-[#06080F]/85 backdrop-blur-xl border-b border-white/[0.08] shadow-[inset_0_-1px_0_rgba(255,255,255,0.03)] md:sticky md:top-0 md:z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-15 flex items-center justify-between gap-2 sm:gap-6">
          <div className="flex items-center gap-2 shrink-1 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
              className="inline-flex items-center gap-2 font-display text-sm sm:text-[17px] font-bold tracking-tight text-white whitespace-nowrap min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
            >
              {safeLogo && (
                <img
                  src={safeLogo}
                  alt={brandName}
                  className="h-6 sm:h-7 max-w-[96px] sm:max-w-[120px] object-contain shrink-0"
                />
              )}
              <span className="truncate">{brandName}</span>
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

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Compact 1-Click Bangla / English Translator Switcher */}
            <div
              role="group"
              aria-label={t('nav.langSwitchLabel', 'Switch language (English / বাংলা)')}
              className="inline-flex items-center rounded-lg border border-white/[0.12] bg-white/[0.04] p-0.5 shrink-0"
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
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] pl-2 pr-1 py-1 text-xs text-slate-200">
                <User className="h-3.5 w-3.5 text-indigo-300 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline max-w-[110px] truncate font-medium">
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
                className={`px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  route === '/login' || route === '/signup'
                    ? 'border-indigo-400/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-slate-200'
                }`}
              >
                <LogIn className="h-3.5 w-3.5 hidden sm:inline" aria-hidden="true" />
                <span>{t('nav.signIn', 'Sign In')}</span>
              </a>
            )}

            <button
              type="button"
              onClick={onPrimaryAction}
              className="awd-btn-primary px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white rounded-lg whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#06080F]"
            >
              {t('nav.newOrder', 'New Order')}
            </button>
          </div>
        </div>
      </header>

      {/* Non-blocking status notification */}
      {notice && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-sm backdrop-blur-md ${
              notice.kind === 'success'
                ? 'bg-emerald-950/65 border-emerald-500/30 text-emerald-200'
                : notice.kind === 'error'
                  ? 'bg-rose-950/65 border-rose-500/30 text-rose-200'
                  : 'bg-indigo-950/65 border-indigo-500/30 text-indigo-200'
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

      {/* Main content viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:py-10 md:pb-16">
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
      <footer className="hidden md:block border-t border-white/[0.08] bg-[#06080F]/75 backdrop-blur-md">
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

      {/* Mobile thumb-zone bottom tab bar (56px height = 6.6% of 844px mobile viewport) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#06080F]/92 backdrop-blur-xl border-t border-white/[0.08]"
      >
        <div className={`grid ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'} h-14`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(route, item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => onNavigate(item.path)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 ${
                  active ? 'text-indigo-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{t(item.labelKey, item.mobileLabel)}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
