/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Lock, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isSafeBrandAssetUrl, type CatalogProject, type DeploymentRecord } from '../lib/types';
import { AdminLoginView } from './components/AdminLoginView';
import { AdminView, type AdminModule } from './components/AdminView';
import { AppShell, type RoutePath } from './components/AppShell';
import { CatalogView } from './components/CatalogView';
import { DashboardView } from './components/DashboardView';
import { LoginView } from './components/LoginView';
import { LogsDrawer } from './components/LogsDrawer';
import { OrderModal } from './components/OrderModal';
import { PosterGalleryView } from './components/PosterGalleryView';
import { ReleasesView } from './components/ReleasesView';
import { AdminPortalSkeletonShell, OrderPortalSkeletonShell } from './components/ShimmerSkeleton';
import { SupportWidgetModal } from './components/SupportWidgetModal';
import { useControlStore } from './lib/controlStore';
import { useI18n } from './lib/i18n';

function readRouteFromPath(): RoutePath {
  const path = window.location.pathname;
  if (path.startsWith('/orders')) return '/orders';
  if (path.startsWith('/dashboard')) return '/dashboard';
  if (path.startsWith('/releases')) return '/releases';
  if (path.startsWith('/posters')) return '/posters';
  if (path.startsWith('/login')) return '/login';
  if (path.startsWith('/signup')) return '/signup';
  if (path.startsWith('/admin/docs')) return '/admin/docs';
  if (path.startsWith('/cf-accounts')) return '/cf-accounts';
  if (path.startsWith('/admin')) return '/admin';
  if (path.startsWith('/docs')) return '/docs';
  return '/';
}

function isProtectedAdminRoute(r: RoutePath): boolean {
  return r === '/admin' || r === '/admin/docs' || r === '/cf-accounts';
}

export default function App() {
  const store = useControlStore();
  const { t } = useI18n();
  const [route, setRoute] = useState<RoutePath>(readRouteFromPath);
  // Strict fail-closed admin session state (verified via HttpOnly cookie / POST /api/admin/login)
  const [isAdminSession, setIsAdminSession] = useState<boolean>(false);
  const [adminSessionChecked, setAdminSessionChecked] = useState<boolean>(false);
  const [adminSetupRequired, setAdminSetupRequired] = useState<boolean>(false);
  const [adminSessionError, setAdminSessionError] = useState<string | null>(null);
  const [isLiveBackend, setIsLiveBackend] = useState<boolean>(false);
  const adminAuthenticatedRef = useRef<boolean>(false);
  const [orderModalProject, setOrderModalProject] = useState<CatalogProject | null>(null);
  const [orderModalReleaseId, setOrderModalReleaseId] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [logsDeploymentId, setLogsDeploymentId] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => {
      setRoute(readRouteFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Verify existing signed HttpOnly Admin session cookie with Worker backend on load
  useEffect(() => {
    let active = true;
    fetch('/api/admin/session', { credentials: 'include' })
      .then(async (res) => {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!ct.includes('application/json')) return null;
        return (await res.json()) as {
          authenticated?: boolean;
          setup_required?: boolean;
          error?: string;
        };
      })
      .then((data) => {
        if (!active || !data) return;
        setIsLiveBackend(true);
        // Never allow an in-flight initial check to overwrite a just-completed claim/login
        if (adminAuthenticatedRef.current) return;
        const authed = Boolean(data.authenticated);
        if (authed) {
          adminAuthenticatedRef.current = true;
        }
        setIsAdminSession(authed);
        setAdminSetupRequired(Boolean(data.setup_required));
        setAdminSessionError(data.error ?? null);
      })
      .catch(() => {
        // Static Vite preview without Worker backend stays fail-closed until AdminLoginView succeeds
      })
      .finally(() => {
        if (active) setAdminSessionChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Hydrate real D1 buyer orders whenever a buyer signs in
  const currentUserId = store.currentUser?.id ?? null;
  useEffect(() => {
    if (currentUserId) {
      void store.refreshBuyerOrders();
    }
  }, [currentUserId, store.refreshBuyerOrders]);

  // Hydrate real D1 admin records whenever an admin session is active
  useEffect(() => {
    if (isAdminSession) {
      void store.refreshAdminData();
    }
  }, [isAdminSession, store.refreshAdminData]);

  // Dynamically sync document <title> with white-label Site Name & Tagline
  const siteName = store.settings.site_name || 'Auto Web Delivery';
  const siteTagline = store.settings.site_tagline || '';
  useEffect(() => {
    document.title = siteTagline ? `${siteName} — ${siteTagline}` : siteName;
  }, [siteName, siteTagline]);

  // Dynamically inject/update <link rel="icon"> whenever Admin uploads or clears a Favicon
  const faviconUrl = store.settings.favicon_url ?? '';
  useEffect(() => {
    const existing = document.querySelector<HTMLLinkElement>('link[data-awd-favicon="true"]');
    if (faviconUrl && isSafeBrandAssetUrl(faviconUrl)) {
      const link = existing ?? document.createElement('link');
      link.rel = 'icon';
      link.setAttribute('data-awd-favicon', 'true');
      link.href = faviconUrl;
      if (!existing) {
        document.head.appendChild(link);
      }
    } else if (existing) {
      existing.remove();
    }
  }, [faviconUrl]);

  const navigate = (next: RoutePath) => {
    if (window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
    setRoute(next);
    window.scrollTo({ top: 0 });
  };

  const handleAdminLoginSuccess = () => {
    adminAuthenticatedRef.current = true;
    setIsAdminSession(true);
    setAdminSetupRequired(false);
    setAdminSessionError(null);
    setAdminSessionChecked(true);
    store.showNotice('success', 'Signed in to Admin Control Panel.');
  };

  const handleAdminLogout = () => {
    adminAuthenticatedRef.current = false;
    setIsAdminSession(false);
    setAdminSetupRequired(false);
    fetch('/api/admin/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
    store.showNotice('info', 'Logged out of Admin Control Panel.');
    navigate('/admin');
  };

  const handleAdminModuleChange = (mod: AdminModule) => {
    const nextPath: RoutePath =
      mod === 'docs' ? '/admin/docs' : mod === 'cf-pool' ? '/cf-accounts' : '/admin';
    if (window.location.pathname !== nextPath) {
      window.history.replaceState({}, '', nextPath);
    }
  };

  const openOrderModal = (project: CatalogProject | null, releaseId: string | null = null) => {
    setOrderModalProject(project);
    setOrderModalReleaseId(releaseId);
    setOrderModalOpen(true);
  };

  const logsDeployment: DeploymentRecord | null = logsDeploymentId
    ? store.deployments.find((d) => d.id === logsDeploymentId) ?? null
    : null;

  const isAdminRoute = isProtectedAdminRoute(route);
  const adminInitialModule: AdminModule =
    route === '/admin/docs' ? 'docs' : route === '/cf-accounts' ? 'cf-pool' : 'overview';

  return (
    <AppShell
      route={route}
      isAdmin={isAdminSession}
      settings={store.settings}
      currentUser={store.currentUser}
      onNavigate={navigate}
      onPrimaryAction={() => openOrderModal(store.projects[0] ?? null)}
      onOpenSupport={() => setSupportModalOpen(true)}
      onSignOut={store.signOut}
      notice={store.notice}
      onDismissNotice={store.dismissNotice}
    >
      {route === '/' && (
        <CatalogView
          projects={store.projects}
          deployments={store.deployments}
          publicManagedDomains={store.publicManagedDomains}
          isLoading={store.catalogLoading}
          onOrderProject={(proj, relId) => openOrderModal(proj, relId ?? null)}
          onGoDashboard={() => navigate('/orders')}
          onGoReleases={() => navigate('/releases')}
        />
      )}

      {(route === '/orders' || route === '/dashboard') &&
        (!store.authChecked ? (
          <OrderPortalSkeletonShell label={t('auth.checkingSession', 'Checking your session…')} />
        ) : store.currentUser ? (
          <DashboardView
            currentUser={store.currentUser}
            loading={store.ordersLoading}
            projects={store.projects}
            deployments={store.deployments}
            tickets={store.tickets}
            settings={store.settings}
            protectedRootDomains={store.protectedRootDomains}
            publicManagedDomains={store.publicManagedDomains}
            usageByDeployment={store.resellerUsage}
            usageLoading={store.usageLoading}
            onRefreshUsage={store.refreshResellerUsage}
            onSubmitTrxId={store.submitTrxId}
            onCompleteTakaPulse={store.completeTakaPulsePayment}
            onAttachCustomDomain={(id, d) => store.attachCustomDomain(id, d, 'buyer')}
            onRemoveCustomDomain={(id) => store.removeCustomDomain(id, 'buyer')}
            onCompleteRenewal={store.completeTakaPulseRenewal}
            onCheckDomainHealth={store.checkDomainHealth}
            onForceSyncKv={(id) => store.forceSyncKv(id, 'buyer')}
            onRequestSiteUpdate={(id) => store.pushUpdateToDeployment(id, 'client')}
            onCreateSupportTicket={store.createSupportTicket}
            onNotifyCopy={(label) => store.showNotice('success', `Copied ${label} to clipboard.`)}
            onGoCatalog={() => navigate('/')}
          />
        ) : (
          <section
            aria-labelledby="orders-signin-title"
            className="max-w-md mx-auto my-10 sm:my-14 awd-surface rounded-2xl p-6 sm:p-8 text-center space-y-5"
          >
            <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 id="orders-signin-title" className="text-xl font-bold text-white">
                {t('auth.ordersSignInTitle', 'Please sign in to view your orders')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'auth.ordersSignInDesc',
                  'Sign in with your account or Google to access your ordered websites, domain settings, and renewals.'
                )}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="awd-btn-primary w-full sm:w-auto h-10 px-5 rounded-xl text-xs font-semibold text-white"
              >
                {t('auth.signInGoogle', 'Sign In / Google Login')}
              </button>
              <button
                type="button"
                onClick={() => navigate('/signup')}
                className="w-full sm:w-auto h-10 px-4 rounded-xl border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-200 transition-colors"
              >
                {t('auth.createAccount', 'Create Account')}
              </button>
            </div>
            <div className="pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="text-xs text-slate-400 hover:text-indigo-300 transition-colors"
              >
                {t('auth.browseCatalog', 'Browse Catalog')}
              </button>
            </div>
          </section>
        ))}

      {route === '/releases' && (
        <ReleasesView
          projects={store.projects}
          deployments={store.deployments}
          settings={store.settings}
          onUpgradeDeployment={(id) => store.pushUpdateToDeployment(id, 'admin')}
          onUpgradeAllOutdated={store.upgradeAllOutdated}
          onPublishRelease={store.publishRelease}
          onOpenLogs={(dep) => setLogsDeploymentId(dep.id)}
        />
      )}

      {route === '/posters' && (
        <PosterGalleryView
          onTryLiveDemo={() => navigate('/')}
          onNotify={store.showNotice}
        />
      )}

      {(route === '/login' || route === '/signup') && (
        <LoginView
          initialMode={route === '/signup' ? 'signup' : 'login'}
          settings={store.settings}
          onEmailSignIn={store.signInWithEmail}
          onEmailSignUp={store.signUpWithEmail}
          onGoogleLogin={store.signInWithGoogle}
          onAuthSuccess={() => navigate('/orders')}
          onSwitchMode={(next) => navigate(next === 'signup' ? '/signup' : '/login')}
        />
      )}

      {route === '/docs' && (
        <section
          aria-labelledby="docs-denied-title"
          className="max-w-lg mx-auto my-10 awd-surface rounded-2xl p-6 sm:p-8 text-center space-y-4"
        >
          <div className="mx-auto h-11 w-11 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-rose-300">
              {t('docs.badge', '403 · Admin Access Only')}
            </p>
            <h1 id="docs-denied-title" className="text-xl sm:text-2xl font-bold text-white">
              {t('docs.title', 'Internal Setup Documentation Is Restricted')}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {t(
                'docs.desc',
                'Platform setup guides and internal deployment tools are restricted to authorized administrators.'
              )}
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white"
            >
              {t('docs.returnCatalog', 'Return to Catalog')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/admin/docs')}
              className="h-10 px-4 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-200 transition-colors"
            >
              {t('docs.adminSignIn', 'Admin Sign In')}
            </button>
          </div>
        </section>
      )}

      {isAdminRoute &&
        (isAdminSession ? (
          <AdminView
            key={route}
            initialModule={adminInitialModule}
            onModuleChange={handleAdminModuleChange}
            adminLoading={store.adminLoading}
            projects={store.projects}
            trackedReleases={store.trackedReleases}
            accounts={store.accounts}
            buyers={store.buyers}
            deployments={store.deployments}
            logs={store.logs}
            settings={store.settings}
            cronHistory={store.cronHistory}
            fleetRollout={store.fleetRollout}
            isFleetUpdating={store.isFleetUpdating}
            centralPushResults={store.centralPushResults}
            isCentralPushing={store.isCentralPushing}
            onPushCentralUpdate={store.pushCentralUpdate}
            onApprovePayment={store.approvePaymentAndAllocate}
            onRejectPayment={store.rejectPayment}
            onVerifyNsAndProvision={store.verifyNsAndProvision}
            onPushUpdate={(id) => store.pushUpdateToDeployment(id, 'admin')}
            onSetLifecycle={store.setDeploymentLifecycle}
            onExtendRenewal={store.extendDeploymentRenewal}
            onCancelAndRelease={store.cancelAndReleaseDeployment}
            onDeleteOrder={store.deleteOrder}
            onAddCustomDomain={(id, d) => store.attachCustomDomain(id, d, 'admin')}
            onRemoveCustomDomain={(id) => store.removeCustomDomain(id, 'admin')}
            onUpgradeAllOutdated={store.upgradeAllOutdated}
            onOpenLogs={(dep) => setLogsDeploymentId(dep.id)}
            onAddCfAccount={store.addCfAccount}
            onUpdateCfAccount={store.updateCfAccount}
            onRotateCfToken={store.rotateCfAccountToken}
            onTestCfAccount={store.testCfAccountConnection}
            onTestCfCredentials={store.testUnsavedCfCredentials}
            onCheckCfHealth={store.checkCfAccountHealth}
            onUpdateCfStatus={store.updateCfAccountStatus}
            onDeleteCfAccount={store.deleteCfAccount}
            onSaveProject={store.saveProject}
            onDeployProjectDemo={store.deployProjectDemo}
            onUploadProjectThumbnail={store.uploadProjectThumbnail}
            onRemoveProjectThumbnail={store.removeProjectThumbnail}
            onToggleProjectActive={store.toggleProjectActive}
            onDeleteProject={store.deleteProject}
            onPublishRelease={store.publishRelease}
            onUpdateRelease={store.updateRelease}
            onDeleteRelease={store.deleteRelease}
            onAddBuyer={store.addBuyer}
            onUpdateBuyerPermissions={store.updateBuyerPermissions}
            onToggleBuyerActive={store.toggleBuyerActive}
            onUploadBrandAsset={store.uploadBrandAsset}
            onRemoveBrandAsset={store.removeBrandAsset}
            onTestGithubConnection={store.testGithubConnection}
            onLoadGithubRepos={store.loadGithubRepos}
            onFetchPaymentSettings={store.fetchPaymentSettings}
            onSavePaymentSettings={store.savePaymentSettings}
            onFetchBotIntro={store.fetchBotIntro}
            onSaveBotIntro={store.saveBotIntro}
            managedDomains={store.managedDomains}
            publicManagedDomains={store.publicManagedDomains}
            protectedRootDomains={store.protectedRootDomains}
            onFetchManagedDomains={store.fetchManagedDomains}
            onCreateManagedDomain={store.createManagedDomain}
            onUpdateManagedDomain={store.updateManagedDomain}
            onDeleteManagedDomain={store.deleteManagedDomain}
            onTestManagedDomain={store.testManagedDomainConnection}
            onFetchMasterDomain={store.fetchMasterDomain}
            onSaveMasterDomain={store.saveMasterDomain}
            onTestMasterDomain={store.testMasterDomainConnection}
            onCheckSubdomainDns={store.checkSubdomainDns}
            onForceSyncKv={(id) => store.forceSyncKv(id, 'admin')}
            onForceSyncProjectDemoKv={store.forceSyncProjectDemoKv}
            onTestAllApis={store.testAllAdminApis}
            onSaveSettings={store.saveSettings}
            onRunCron={store.runCronMaintenance}
            onExitAdmin={handleAdminLogout}
          />
        ) : adminSessionChecked ? (
          <AdminLoginView
            settings={store.settings}
            setupRequired={adminSetupRequired}
            isLiveBackend={isLiveBackend}
            initialError={adminSessionError}
            onLoginSuccess={handleAdminLoginSuccess}
            onReturnStore={() => navigate('/')}
          />
        ) : (
          <AdminPortalSkeletonShell
            label={t('auth.checkingAdminSession', 'Checking admin session…')}
          />
        ))}

      {orderModalOpen && (
        <OrderModal
          currentUser={store.currentUser}
          project={orderModalProject}
          initialReleaseId={orderModalReleaseId}
          projects={store.projects}
          settings={store.settings}
          protectedRootDomains={store.protectedRootDomains}
          publicManagedDomains={store.publicManagedDomains}
          onClose={() => setOrderModalOpen(false)}
          onRequireSignIn={() => {
            setOrderModalOpen(false);
            navigate('/login');
          }}
          onSubmitOrder={store.createOrder}
          onCompleteTakaPulse={store.completeTakaPulsePayment}
          onNotifyCopy={(label) => store.showNotice('success', `Copied ${label} to clipboard.`)}
          onOrderCreated={() => navigate('/orders')}
        />
      )}

      <SupportWidgetModal
        open={supportModalOpen}
        showFloatingButton={!isAdminRoute && route !== '/posters'}
        settings={store.settings}
        onOpen={() => setSupportModalOpen(true)}
        onClose={() => setSupportModalOpen(false)}
      />

      <LogsDrawer
        deployment={logsDeployment}
        logs={store.logs}
        onClose={() => setLogsDeploymentId(null)}
      />
    </AppShell>
  );
}
