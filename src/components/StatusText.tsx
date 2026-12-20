import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  XCircle,
} from 'lucide-react';
import type { CfAccountStatus, DeploymentStatus } from '../../lib/types';

export function DeploymentStatusText({ status }: { status: DeploymentStatus }) {
  switch (status) {
    case 'live':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Live
        </span>
      );
    case 'provisioning':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 whitespace-nowrap">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          Provisioning
        </span>
      );
    case 'updating':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 whitespace-nowrap">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          Updating
        </span>
      );
    case 'awaiting_ns':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Awaiting NS
        </span>
      );
    case 'payment_submitted':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Verify payment
        </span>
      );
    case 'awaiting_payment':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Awaiting payment
        </span>
      );
    case 'suspended':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Suspended
        </span>
      );
    case 'suspended_expired':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Expired
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Failed
        </span>
      );
    case 'cancelled_ns_expired':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          NS expired
        </span>
      );
  }
}

export function AccountStatusText({ status }: { status: CfAccountStatus }) {
  switch (status) {
    case 'active':
      return <span className="text-xs font-medium text-emerald-400 whitespace-nowrap">Active</span>;
    case 'full':
      return <span className="text-xs font-medium text-indigo-400 whitespace-nowrap">Full (100/100)</span>;
    case 'flagged':
      return <span className="text-xs font-medium text-amber-400 whitespace-nowrap">Flagged</span>;
    case 'disabled':
      return <span className="text-xs font-medium text-slate-400 whitespace-nowrap">Disabled</span>;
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
