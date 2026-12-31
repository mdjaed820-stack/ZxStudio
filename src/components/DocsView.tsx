import {
  Check,
  Copy,
  Database,
  FileCode2,
  GitBranch,
  KeyRound,
  Lock,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { resolveRuntimeOrigin, type CatalogProject, type SystemSettings } from '../../lib/types';

interface DocsViewProps {
  settings: SystemSettings;
  projects: CatalogProject[];
}

interface PromptCardItem {
  id: string;
  step: string;
  title: string;
  targetFile: string;
  summary: string;
  icon: typeof FileCode2;
  prompt: string;
}

const QUICK_START_BULLETS = [
  {
    lead: 'Only 2 contract files required:',
    body: 'Every private client repo only needs .github/workflows/provision.yml and wrangler.template.toml. Master Panel never cares about internal source folder layout.',
  },
  {
    lead: 'Zero Cloudflare secrets in GitHub:',
    body: 'Never store Cloudflare API tokens in GitHub repo settings. provision.yml fetches decrypted credentials once via job_token and masks them with ::add-mask::.',
  },
  {
    lead: 'Migrations-only D1 schema:',
    body: 'All client database tables must live in clean idempotent SQL files under migrations/ so automated deploys run wrangler d1 migrations apply --remote.',
  },
  {
    lead: 'Centralized Master R2 media:',
    body: 'Free pool accounts never create R2 buckets. Client workers read R2_MEDIA_PREFIX (sites/{deployment_id}/) pointing to your single Master R2 bucket.',
  },
];

export function DocsView({ settings, projects }: DocsViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id ?? 'custom');
  const [pkgSlug, setPkgSlug] = useState<string>(projects[0]?.slug ?? 'topup-buzz');
  const [buildCommand, setBuildCommand] = useState<string>('npm run build');
  const [workerEntry, setWorkerEntry] = useState<string>('');
  const [migrationsDir, setMigrationsDir] = useState<string>('migrations');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleProjectPick = (projectId: string) => {
    setSelectedProjectId(projectId);
    const matched = projects.find((p) => p.id === projectId);
    if (matched) {
      setPkgSlug(matched.slug);
    }
  };

  const cleanSlug = pkgSlug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'my-web-package';
  const cleanBuild = buildCommand.trim() || 'npm run build';
  const cleanMigrations = migrationsDir.trim().replace(/^\/+|\/+$/g, '') || 'migrations';
  const cleanEntry = workerEntry.trim();
  const panelUrl = resolveRuntimeOrigin(settings.site_url || settings.master_panel_url);
  const masterR2 = settings.master_r2_bucket;

  const prompts = useMemo<PromptCardItem[]>(() => {
    const entryDirective = cleanEntry
      ? `Use "${cleanEntry}" as the worker entry file (verify it exists after running "${cleanBuild}").`
      : `Inspect package.json, existing wrangler.toml/wrangler.jsonc, and the build output of "${cleanBuild}" to auto-detect the real worker entry path (e.g. dist/_worker.js, .open-next/worker.js, or src/index.ts).`;

    const prompt1 = `Inspect this repository ("${cleanSlug}") and generate a production-ready wrangler.template.toml at the repository root for Auto Web Delivery's automated Cloudflare Workers provisioning.

Requirements:
1. ${entryDirective}
2. Detect the real SQL migrations directory (expected: "${cleanMigrations}/") and configure [[d1_databases]] with binding = "DB", migrations_dir = "${cleanMigrations}", database_name = "__D1_NAME__", and database_id = "__D1_ID__".
3. Use ONLY these exact placeholders (replaced at deploy time by GitHub Actions):
   - name = "__WORKER_NAME__"
   - routes = [{ pattern = "__CUSTOM_DOMAIN__", custom_domain = true }]
   - database_name = "__D1_NAME__"
   - database_id = "__D1_ID__"
   - [vars] DEPLOYMENT_ID = "__DEPLOYMENT_ID__", R2_MEDIA_PREFIX = "__R2_PREFIX__", MASTER_R2_BUCKET = "${masterR2}"
4. Do NOT add [[r2_buckets]] bindings (free Cloudflare pool accounts must never require R2 billing verification; all media routes through the single Master R2 bucket "${masterR2}" under prefix "__R2_PREFIX__").
5. Output ONLY the verified wrangler.template.toml and a 3-line summary of the detected worker_entry, migrations_dir, and build_command.`;

    const prompt2 = `Create .github/workflows/provision.yml in this repository ("${cleanSlug}") for zero-leak automated deployment triggered by the Auto Web Delivery Master Control Panel.

Workflow contract:
1. Trigger on workflow_dispatch with 3 required string inputs: deployment_id, job_token, and callback_url (default: "${panelUrl}") — plus optional custom_domain and zone_name inputs.
2. Never read CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID from GitHub Secrets.
3. Step 1 (Fetch & Mask): POST to "\${{ inputs.callback_url }}/api/internal/deploy-context" with JSON {"deployment_id","job_token"}. Immediately mask cf_api_token, cf_account_id, and admin_setup_token using "::add-mask::" before exporting to GITHUB_ENV.
4. Step 2 (Build): Install dependencies and run "${cleanBuild}".
5. Step 3 (Client D1 + Migrations): If d1_database_id is empty, run \`npx wrangler d1 create "\${D1_NAME}"\` and parse the returned UUID. Render wrangler.template.toml by substituting __WORKER_NAME__, __CUSTOM_DOMAIN__, __D1_NAME__, __D1_ID__, __DEPLOYMENT_ID__, and __R2_PREFIX__ into wrangler.toml (using \`custom_domain = true\` for \`*.jahid.host\`, never \`zone_name = "<subdomain>"\`), then apply SQL migrations from "${cleanMigrations}/" using \`npx wrangler d1 migrations apply "\${D1_NAME}" --remote\`.
6. Step 4 (Deploy): Run \`npx wrangler deploy\`, capture the deployed \`https://*.workers.dev\` URL from the Wrangler output into \`CAPTURED_WORKERS_URL\`. Bypass \`ROUTES_KV\` completely when \`bypass_router_kv\` is true or host ends with \`.jahid.host\`.
7. Step 5 (Callback — always run): POST completion status ("live" or "failed"), d1_database_id, worker_name, workers_dev_url (using CAPTURED_WORKERS_URL), live_url, and error message (if any) back to "\${{ inputs.callback_url }}/api/internal/deploy-complete" authenticated with the same job_token.`;

    const prompt3 = `Audit this entire repository ("${cleanSlug}") for any runtime database schema creation or migration logic inside API routes, middleware, or worker startup handlers (e.g. CREATE TABLE, ALTER TABLE, CREATE INDEX, or bootstrap schema helpers).

Tasks:
1. Remove ALL runtime DDL / CREATE TABLE statements from API handlers so Cloudflare Workers execute zero schema checks on live requests.
2. Extract every table, foreign key, and performance index into clean, idempotent Cloudflare D1 SQL migration file(s) inside "${cleanMigrations}/0001_init.sql" (using CREATE TABLE IF NOT EXISTS and CREATE INDEX IF NOT EXISTS, SQLite/D1 syntax).
3. Ensure every query in the app uses parameterized D1 \`.prepare(...).bind(...)\` bindings.
4. Keep the schema compatible with \`npx wrangler d1 migrations apply <db> --remote\` during automated provisioning and future zero-downtime release upgrades.`;

    return [
      {
        id: 'prompt-wrangler',
        step: 'Prompt 01',
        title: 'Auto-Detect Repo Structure & Generate wrangler.template.toml',
        targetFile: 'wrangler.template.toml',
        summary:
          'Paste inside any client repo in AI Studio to detect worker_entry, migrations_dir, and build_command and emit a placeholder-ready template.',
        icon: FileCode2,
        prompt: prompt1,
      },
      {
        id: 'prompt-workflow',
        step: 'Prompt 02',
        title: 'Generate Zero-Leak .github/workflows/provision.yml',
        targetFile: '.github/workflows/provision.yml',
        summary:
          'Creates the masked GitHub Actions deploy runner wired to /api/internal/deploy-context, D1 creation/migrations, and /api/internal/deploy-complete.',
        icon: GitBranch,
        prompt: prompt2,
      },
      {
        id: 'prompt-migrations',
        step: 'Prompt 03',
        title: 'Convert Runtime Schema Checks to Clean D1 Migrations',
        targetFile: `${cleanMigrations}/0001_init.sql`,
        summary:
          'Extracts runtime CREATE TABLE logic out of API handlers into clean, idempotent SQL files ready for automated D1 provisioning.',
        icon: Database,
        prompt: prompt3,
      },
    ];
  }, [cleanSlug, cleanBuild, cleanEntry, cleanMigrations, masterR2, panelUrl]);

  const copyPrompt = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Concise Quick-Start Summary */}
      <section className="awd-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">
              Admin-Only Quick-Start Contract
            </h2>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            Master Panel: {panelUrl} · Master R2: {masterR2}
          </span>
        </div>

        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {QUICK_START_BULLETS.map((item) => (
            <li
              key={item.lead}
              className="rounded-xl bg-[#070910] border border-white/[0.06] px-4 py-3 text-xs leading-relaxed text-slate-300"
            >
              <strong className="text-white font-semibold">{item.lead}</strong>{' '}
              <span className="text-slate-400">{item.body}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* 2. Optional Dynamic Variable Quick-Fill */}
      <section className="awd-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              Dynamic Prompt Quick-Fill
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Optional: pick a package or enter a repo slug and build command to auto-fill all 3 AI Studio prompts below.
            </p>
          </div>
          <span className="font-mono text-[11px] text-indigo-300 whitespace-nowrap">
            Live interpolation active
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
          <div>
            <label htmlFor="docs-preset-pkg" className="block text-[11px] font-medium text-slate-400 mb-1">
              Catalog Package
            </label>
            <select
              id="docs-preset-pkg"
              value={selectedProjectId}
              onChange={(e) => handleProjectPick(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.slug})
                </option>
              ))}
              <option value="custom">Custom repository...</option>
            </select>
          </div>

          <div>
            <label htmlFor="docs-pkg-slug" className="block text-[11px] font-medium text-slate-400 mb-1">
              Package Slug
            </label>
            <input
              id="docs-pkg-slug"
              type="text"
              value={pkgSlug}
              onChange={(e) => {
                setSelectedProjectId('custom');
                setPkgSlug(e.target.value);
              }}
              placeholder="topup-buzz"
              className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label htmlFor="docs-build-cmd" className="block text-[11px] font-medium text-slate-400 mb-1">
              Build Command
            </label>
            <input
              id="docs-build-cmd"
              type="text"
              value={buildCommand}
              onChange={(e) => setBuildCommand(e.target.value)}
              placeholder="npm run build"
              className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label htmlFor="docs-worker-entry" className="block text-[11px] font-medium text-slate-400 mb-1">
              Worker Entry (optional)
            </label>
            <input
              id="docs-worker-entry"
              type="text"
              value={workerEntry}
              onChange={(e) => setWorkerEntry(e.target.value)}
              placeholder="Auto-detect"
              className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label htmlFor="docs-migrations-dir" className="block text-[11px] font-medium text-slate-400 mb-1">
              Migrations Folder
            </label>
            <input
              id="docs-migrations-dir"
              type="text"
              value={migrationsDir}
              onChange={(e) => setMigrationsDir(e.target.value)}
              placeholder="migrations"
              className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </section>

      {/* 3. 1-Click Copyable AI Studio / AI Prompts */}
      <div className="space-y-4">
        {prompts.map((item) => {
          const Icon = item.icon;
          const isCopied = copiedId === item.id;
          return (
            <article key={item.id} className="awd-surface rounded-2xl overflow-hidden">
              <div className="px-5 py-4 bg-white/[0.02] border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                    <span className="font-mono uppercase tracking-[0.14em] text-indigo-300 font-semibold inline-flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {item.step}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono text-slate-300">{item.targetFile}</span>
                  </div>
                  <h3 className="text-sm sm:text-base font-bold text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.summary}</p>
                </div>

                <button
                  type="button"
                  onClick={() => copyPrompt(item.id, item.prompt)}
                  className={`h-9 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors self-start sm:self-center ${
                    isCopied
                      ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                      : 'awd-btn-primary text-white'
                  }`}
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy Prompt
                    </>
                  )}
                </button>
              </div>

              <pre className="p-4 sm:p-5 bg-[#06080F] text-xs font-mono leading-relaxed text-slate-200 whitespace-pre-wrap break-words overflow-x-auto">
                <code>{item.prompt}</code>
              </pre>
            </article>
          );
        })}
      </div>

      {/* 4. Auto-Detected Live API, Webhook & cURL Snippets */}
      <section className="awd-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">
              Auto-Detected Endpoints &amp; Copyable cURL Examples
            </h2>
          </div>
          <span className="font-mono text-[11px] text-emerald-300">
            Origin: {panelUrl}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {[
            {
              id: 'curl-version',
              label: 'Live Version Check (cURL)',
              code: `curl -s "${panelUrl}/api/public/version?slug=${cleanSlug}&current=1.0.0"`,
            },
            {
              id: 'curl-update',
              label: 'Client 1-Click Update Request (cURL)',
              code: `curl -X POST "${panelUrl}/api/client/request-update" \\\n  -H "Content-Type: application/json" \\\n  -d '{"deployment_id":"dep_xxx","update_token":"YOUR_TOKEN"}'`,
            },
            {
              id: 'webhook-takapulse',
              label: 'TakaPulse Payment Webhook URL',
              code: `${panelUrl}/api/webhooks/takapulse`,
            },
            {
              id: 'oauth-google-callback',
              label: 'Google OAuth 2.0 Authorized Redirect URI',
              code: `${panelUrl}/api/auth/google/callback`,
            },
          ].map((snippet) => {
            const isCopied = copiedId === snippet.id;
            return (
              <div
                key={snippet.id}
                className="rounded-xl bg-[#070910] border border-white/[0.07] p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">{snippet.label}</span>
                  <button
                    type="button"
                    onClick={() => copyPrompt(snippet.id, snippet.code)}
                    className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-medium text-slate-300 inline-flex items-center gap-1"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="rounded-lg bg-[#040508] border border-white/[0.07] px-3 py-2 text-[11px] font-mono text-indigo-200 overflow-x-auto whitespace-pre-wrap break-all">
                  <code>{snippet.code}</code>
                </pre>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Compact Master Worker Secrets Reminder */}
      <section className="awd-surface rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs">
          <KeyRound className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-slate-400 leading-relaxed">
            <strong className="text-slate-200">Master Worker Secrets only:</strong>{' '}
            Set <span className="font-mono text-indigo-300">MASTER_ENCRYPTION_KEY</span>,{' '}
            <span className="font-mono text-indigo-300">GITHUB_DISPATCH_TOKEN</span>,{' '}
            <span className="font-mono text-indigo-300">ADMIN_API_SECRET</span>, and{' '}
            <span className="font-mono text-indigo-300">SESSION_SECRET</span> via{' '}
            <span className="font-mono text-slate-200">npx wrangler secret put</span>. Client repos stay secret-free.
          </div>
        </div>
      </section>
    </div>
  );
}
