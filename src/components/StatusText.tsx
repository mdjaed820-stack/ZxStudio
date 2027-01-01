import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  XCircle,
} from 'lucide-react';
import type { CfAccountStatus, DeploymentStatus } from '../../lib/types';
import { useI18n } from '../lib/i18n';

export function DeploymentStatusText({ status }: { status: DeploymentStatus }) {
  const { t } = useI18n();
  switch (status) {
    case 'live':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.live', 'Live')}
        </span>
      );
    case 'provisioning':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 whitespace-nowrap">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          {t('status.provisioning', 'Provisioning')}
        </span>
      );
    case 'updating':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300 whitespace-nowrap">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          {t('status.updating', 'Updating')}
        </span>
      );
    case 'awaiting_ns':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.awaiting_ns', 'Awaiting NS')}
        </span>
      );
    case 'payment_submitted':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-medium text-violet-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.payment_submitted', 'Verify payment')}
        </span>
      );
    case 'awaiting_payment':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.awaiting_payment', 'Awaiting payment')}
        </span>
      );
    case 'suspended':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <PauseCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.suspended', 'Suspended')}
        </span>
      );
    case 'suspended_expired':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.suspended_expired', 'Expired')}
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.failed', 'Failed')}
        </span>
      );
    case 'cancelled_ns_expired':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-400 whitespace-nowrap">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('status.cancelled_ns_expired', 'NS expired')}
        </span>
      );
  }
}

export function AccountStatusText({ status }: { status: CfAccountStatus }) {
  const { t } = useI18n();
  switch (status) {
    case 'active':
      return (
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
          {t('acct.active', 'Active')}
        </span>
      );
    case 'full':
      return (
        <span className="inline-flex items-center rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 whitespace-nowrap">
          {t('acct.full', 'Full (100/100)')}
        </span>
      );
    case 'flagged':
      return (
        <span className="inline-flex items-center rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap">
          {t('acct.flagged', 'Flagged')}
        </span>
      );
    case 'disabled':
      return (
        <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-400 whitespace-nowrap">
          {t('acct.disabled', 'Disabled')}
        </span>
      );
  }
}

export function formatBdt(amount: number): string {
  return `৳${amount.toLocaleString('en-US')}`;
}

export function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diffMs = Date.parse(iso) - Date.now();
  const absHours = Math.round(Math.abs(diffMs) / 3600000);
  if (absHours < 1) return diffMs >= 0 ? 'in <1h' : '<1h ago';
  if (absHours < 48) return diffMs >= 0 ? `in ${absHours}h` : `${absHours}h ago`;
  const days = Math.round(absHours / 24);
  return diffMs >= 0 ? `in ${days}d` : `${days}d ago`;
}
