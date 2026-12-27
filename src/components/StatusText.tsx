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
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          Live
        </span>
      );
    case 'provisioning':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 whitespace-nowrap">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          Provisioning
        </span>
      );
    case 'updating':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300 whitespace-nowrap">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          Updating
        </span>
      );
    case 'awaiting_ns':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          Awaiting NS
        </span>
      );
    case 'payment_submitted':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-medium text-violet-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          Verify payment
        </span>
      );
    case 'awaiting_payment':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-300 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          Awaiting payment
        </span>
      );
    case 'suspended':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <PauseCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          Suspended
        </span>
      );
    case 'suspended_expired':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          Expired
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 whitespace-nowrap">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          Failed
        </span>
      );
    case 'cancelled_ns_expired':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-400 whitespace-nowrap">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          NS expired
        </span>
      );
  }
}

export function AccountStatusText({ status }: { status: CfAccountStatus }) {
  switch (status) {
    case 'active':
      return (
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
          Active
        </span>
      );
    case 'full':
      return (
        <span className="inline-flex items-center rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 whitespace-nowrap">
          Full (100/100)
        </span>
      );
    case 'flagged':
      return (
        <span className="inline-flex items-center rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap">
          Flagged
        </span>
      );
    case 'disabled':
      return (
        <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-slate-400 whitespace-nowrap">
          Disabled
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
