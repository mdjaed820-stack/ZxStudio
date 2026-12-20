/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isSafeBrandAssetUrl, type CatalogProject, type DeploymentRecord } from '../lib/types';
import { AdminView, type AdminModule } from './components/AdminView';
import { AppShell, type RoutePath } from './components/AppShell';
import { CatalogView } from './components/CatalogView';
import { DashboardView } from './components/DashboardView';
import { LoginView } from './components/LoginView';
import { LogsDrawer } from './components/LogsDrawer';
import { OrderModal } from './components/OrderModal';
import { ReleasesView } from './components/ReleasesView';
import { useControlStore } from './lib/controlStore';

function readRouteFromPath(): RoutePath {
  const path = window.location.pathname;
  if (path.startsWith('/orders')) return '/orders';
  if (path.startsWith('/dashboard')) return '/dashboard';
  if (path.startsWith('/releases')) return '/releases';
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
  const [route, setRoute] = useState<RoutePath>(readRouteFromPath);
  // Keep admin UI visibility strictly in memory (never store auth tokens in localStorage)
  const [isAdminSession, setIsAdminSession] = useState<boolean>(() =>
    isProtectedAdminRoute(readRouteFromPath())
  );
  const [orderModalProject, setOrderModalProject] = useState<CatalogProject | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [logsDeploymentId, setLogsDeploymentId] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => {
      const next = readRouteFromPath();
      setRoute(next);
      if (isProtectedAdminRoute(next)) {
        setIsAdminSession(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
    if (isProtectedAdminRoute(next)) {
      setIsAdminSession(true);
    }
    setRoute(next);
    window.scrollTo({ top: 0 });
  };

  const handleExitAdmin = () => {
    setIsAdminSession(false);
    navigate('/');
  };

  const handleAdminModuleChange = (mod: AdminModule) => {
    const nextPath: RoutePath =
      mod === 'docs' ? '/admin/docs' : mod === 'cf-pool' ? '/cf-accounts' : '/admin';
    if (window.location.pathname !== nextPath) {
      window.history.replaceState({}, '', nextPath);
    }
  };

  const openOrderModal = (project: CatalogProject | null) => {
    setOrderModalProject(project);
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
      onSignOut={store.signOut}
      notice={store.notice}
      onDismissNotice={store.dismissNotice}
    >
      {route === '/' && (
        <CatalogView
          projects={store.projects}
          deployments={store.deployments}
          onOrderProject={(proj) => openOrderModal(proj)}
          onGoDashboard={() => navigate('/orders')}
          onGoReleases={() => navigate('/releases')}
        />
      )}

      {(route === '/orders' || route === '/dashboard') && (
        <DashboardView
          projects={store.projects}
          deployments={store.deployments}
          tickets={store.tickets}
          settings={store.settings}
          onSubmitTrxId={store.submitTrxId}
          onCompleteTakaPulse={store.completeTakaPulsePayment}
          onAttachCustomDomain={(id, d) => store.attachCustomDomain(id, d, 'buyer')}
          onRemoveCustomDomain={(id) => store.removeCustomDomain(id, 'buyer')}
          onCompleteRenewal={store.completeTakaPulseRenewal}
          onCheckDomainHealth={store.checkDomainHealth}
          onRequestSiteUpdate={(id) => store.pushUpdateToDeployment(id, 'client')}
          onCreateSupportTicket={store.createSupportTicket}
          onNotifyCopy={(label) => store.showNotice('success', `Copied ${label} to clipboard.`)}
          onGoCatalog={() => navigate('/')}
        />
      )}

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
              403 · Admin Access Only
            </p>
            <h1 id="docs-denied-title" className="text-xl sm:text-2xl font-bold text-white">
              Internal Setup Documentation Is Restricted
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              Platform setup guides and internal deployment tools are restricted to authorized administrators.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white"
            >
              Return to Catalog
            </button>
            <button
              type="button"
              onClick={() => navigate('/admin/docs')}
              className="h-10 px-4 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-200 transition-colors"
            >
              Admin Sign In
            </button>
          </div>
        </section>
      )}

      {isAdminRoute && (
        <AdminView
          key={route}
          initialModule={adminInitialModule}
          onModuleChange={handleAdminModuleChange}
          projects={store.projects}
          accounts={store.accounts}
          buyers={store.buyers}
          deployments={store.deployments}
          logs={store.logs}
          settings={store.settings}
          cronHistory={store.cronHistory}
          fleetRollout={store.fleetRollout}
          isFleetUpdating={store.isFleetUpdating}
          onApprovePayment={store.approvePaymentAndAllocate}
          onRejectPayment={store.rejectPayment}
          onVerifyNsAndProvision={store.verifyNsAndProvision}
          onPushUpdate={(id) => store.pushUpdateToDeployment(id, 'admin')}
          onSetLifecycle={store.setDeploymentLifecycle}
          onExtendRenewal={store.extendDeploymentRenewal}
          onCancelAndRelease={store.cancelAndReleaseDeployment}
          onAddCustomDomain={(id, d) => store.attachCustomDomain(id, d, 'admin')}
          onRemoveCustomDomain={(id) => store.removeCustomDomain(id, 'admin')}
          onUpgradeAllOutdated={store.upgradeAllOutdated}
          onOpenLogs={(dep) => setLogsDeploymentId(dep.id)}
          onAddCfAccount={store.addCfAccount}
          onRotateCfToken={store.rotateCfAccountToken}
          onCheckCfHealth={store.checkCfAccountHealth}
          onUpdateCfStatus={store.updateCfAccountStatus}
          onSaveProject={store.saveProject}
          onToggleProjectActive={store.toggleProjectActive}
          onDeleteProject={store.deleteProject}
          onPublishRelease={store.publishRelease}
          onAddBuyer={store.addBuyer}
          onToggleBuyerActive={store.toggleBuyerActive}
          onSaveSettings={store.saveSettings}
          onRunCron={store.runCronMaintenance}
          onResetState={store.resetDemoState}
          onExitAdmin={handleExitAdmin}
        />
      )}

      {orderModalOpen && (
        <OrderModal
          project={orderModalProject}
          projects={store.projects}
          settings={store.settings}
          onClose={() => setOrderModalOpen(false)}
          onSubmitOrder={store.createOrder}
          onCompleteTakaPulse={store.completeTakaPulsePayment}
          onNotifyCopy={(label) => store.showNotice('success', `Copied ${label} to clipboard.`)}
          onOrderCreated={() => navigate('/orders')}
        />
      )}

      <LogsDrawer
        deployment={logsDeployment}
        logs={store.logs}
        onClose={() => setLogsDeploymentId(null)}
      />
    </AppShell>
  );
}
