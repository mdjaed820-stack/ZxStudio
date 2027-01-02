import { X } from 'lucide-react';
import type { DeploymentLog, DeploymentRecord } from '../../lib/types';
import { DeploymentStatusText } from './StatusText';

interface LogsDrawerProps {
  deployment: DeploymentRecord | null;
  logs: DeploymentLog[];
  onClose: () => void;
}

export function LogsDrawer({ deployment, logs, onClose }: LogsDrawerProps) {
  if (!deployment) return null;

  const filtered = logs.filter((l) => l.deployment_id === deployment.id);

  return (
    <div
      className="fixed inset-0 z-[100] flex justify-end bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="logs-drawer-title"
    >
      <div className="w-full max-w-lg bg-gradient-to-b from-[#101420] to-[#080a12] h-full border-l border-white/[0.1] shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="logs-drawer-title" className="text-base font-semibold text-white truncate">
              Deployment logs · {deployment.domain}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
              <DeploymentStatusText status={deployment.status} />
              <span aria-hidden="true">·</span>
              <span className="font-mono">{deployment.id}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{deployment.r2_prefix}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close logs drawer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5 py-3.5 bg-white/[0.025] border-b border-white/[0.08] grid grid-cols-2 gap-3 text-xs">
          <div>
            <span className="text-slate-400 block">Pool account</span>
            <span className="font-medium text-slate-100">
              {deployment.cf_account_label ?? 'Unallocated (payment gated)'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Capacity weight</span>
            <span className="font-mono font-medium text-slate-100 tabular-nums">
              {deployment.capacity_weight} / 100
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Client D1</span>
            <span className="font-mono text-slate-200 truncate block">
              {deployment.client_d1_name ?? '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Deployed version</span>
            <span className="font-mono text-indigo-300 truncate block">
              {deployment.deployed_version ? `v${deployment.deployed_version}` : '—'}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <p className="text-sm text-slate-400">No log entries recorded for this deployment yet.</p>
          ) : (
            <ol className="divide-y divide-white/[0.06]">
              {filtered.map((entry) => (
                <li key={entry.id} className="py-3.5 first:pt-0">
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <span
                      className={`font-medium capitalize ${
                        entry.level === 'success'
                          ? 'text-emerald-400'
                          : entry.level === 'warn'
                            ? 'text-amber-400'
                            : entry.level === 'error'
                              ? 'text-rose-400'
                              : 'text-indigo-300'
                      }`}
                    >
                      {entry.stage} · {entry.level}
                    </span>
                    <time className="font-mono text-slate-500 tabular-nums">
                      {new Date(entry.created_at).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="text-sm text-slate-200 leading-relaxed">{entry.message}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
