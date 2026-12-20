import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { BLUEPRINT_FILES } from '../data/blueprints';

export function BlueprintsView({ embedded = false }: { embedded?: boolean }) {
  const [selectedId, setSelectedId] = useState(BLUEPRINT_FILES[0].id);
  const [copied, setCopied] = useState(false);

  const active = BLUEPRINT_FILES.find((f) => f.id === selectedId) ?? BLUEPRINT_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(active.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="space-y-5">
      {!embedded && (
        <div className="pb-5 border-b border-white/[0.08]">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Architecture Files
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-2xl">
            Inspect and copy the Cloudflare D1 migration SQL, Hono v5 Worker routes, Web Crypto AES-GCM module, Cloudflare API client, Cron cleanup handler, and zero-leak GitHub Actions workflow.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside className="lg:col-span-4 space-y-1.5">
          {BLUEPRINT_FILES.map((file) => {
            const isSelected = file.id === active.id;
            return (
              <button
                key={file.id}
                type="button"
                onClick={() => {
                  setSelectedId(file.id);
                  setCopied(false);
                }}
                className={`w-full text-left px-4 py-3 rounded-xl border transition-colors ${
                  isSelected
                    ? 'awd-surface border-indigo-500/50 text-white'
                    : 'bg-transparent border-transparent hover:bg-white/[0.04] hover:border-white/[0.08] text-slate-300'
                }`}
              >
                <div className="text-sm font-semibold">{file.title}</div>
                <div className="font-mono text-[11px] text-indigo-300 mt-0.5 truncate">
                  {file.path}
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-snug">{file.summary}</p>
              </button>
            );
          })}
        </aside>

        <section className="lg:col-span-8 awd-surface rounded-2xl overflow-hidden">
          <div className="px-4 py-3 bg-white/[0.025] border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-xs font-medium text-white truncate">
                {active.path}
              </div>
              <div className="text-[11px] text-slate-400">{active.language.toUpperCase()}</div>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="h-8 px-3 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy File
                </>
              )}
            </button>
          </div>

          <pre className="p-4 text-xs font-mono leading-relaxed text-slate-200 overflow-x-auto max-h-[65vh] bg-[#06080F]">
            <code>{active.content}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
