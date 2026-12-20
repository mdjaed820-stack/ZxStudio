import schemaSql from '../../migrations/0001_master_saas.sql?raw';
import cryptoTs from '../../lib/crypto.ts?raw';
import cloudflareApiTs from '../../lib/cloudflare-api.ts?raw';
import githubActionsTs from '../../lib/github-actions.ts?raw';
import workerIndexTs from '../../worker/index.ts?raw';
import provisionYml from '../../.github/workflows/provision.yml?raw';
import wranglerToml from '../../wrangler.toml.example?raw';

export interface BlueprintFile {
  id: string;
  path: string;
  title: string;
  summary: string;
  language: string;
  content: string;
}

export const BLUEPRINT_FILES: BlueprintFile[] = [
  {
    id: 'sql',
    path: 'migrations/0001_master_saas.sql',
    title: 'D1 Master Schema',
    summary: '5 tables with foreign keys, Best-Fit index, and zero runtime CREATE TABLE checks.',
    language: 'sql',
    content: schemaSql,
  },
  {
    id: 'worker',
    path: 'worker/index.ts',
    title: 'Hono v5 Worker & Cron',
    summary: 'Buyer, Admin, Internal zero-leak APIs, atomic Best-Fit allocation, and 6h Cron handler.',
    language: 'typescript',
    content: workerIndexTs,
  },
  {
    id: 'crypto',
    path: 'lib/crypto.ts',
    title: 'Web Crypto AES-GCM',
    summary: 'Encrypts pooled CF API tokens at rest and hashes 1-time job tokens with SHA-256.',
    language: 'typescript',
    content: cryptoTs,
  },
  {
    id: 'cf-api',
    path: 'lib/cloudflare-api.ts',
    title: 'Cloudflare API Helper',
    summary: '3-second AbortSignal timeouts for adding zones, reading NS, and safe pending zone cleanup.',
    language: 'typescript',
    content: cloudflareApiTs,
  },
  {
    id: 'gh-dispatch',
    path: 'lib/github-actions.ts',
    title: 'Zero-Leak Dispatch',
    summary: 'Triggers workflow_dispatch passing only deployment_id, job_token, and callback_url.',
    language: 'typescript',
    content: githubActionsTs,
  },
  {
    id: 'workflow',
    path: '.github/workflows/provision.yml',
    title: 'GitHub Actions Workflow',
    summary: 'Fetches context, masks secrets with ::add-mask::, provisions D1 + Worker, and calls back.',
    language: 'yaml',
    content: provisionYml,
  },
  {
    id: 'wrangler',
    path: 'wrangler.toml.example',
    title: 'Wrangler Configuration',
    summary: 'MASTER_DB D1 binding, single MASTER_R2 bucket, Cron schedule, and secret checklist.',
    language: 'toml',
    content: wranglerToml,
  },
];
