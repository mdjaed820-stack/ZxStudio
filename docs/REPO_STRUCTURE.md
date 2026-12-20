# Auto Web Delivery — Admin-Only Repo Setup Assistant

> **Access Policy:** Repository structure documentation and provisioning prompts are **Admin-Only** (`/admin/docs` inside the Admin Control Workspace, backed by `verifyAdminAuth` on `/api/admin/docs/context`). Buyers and public visitors never see this guide.

## Quick-Start Contract

- **Only 2 files matter in any client repo:** `.github/workflows/provision.yml` and `wrangler.template.toml`. Master Panel never cares about internal source folder layouts.
- **Zero Cloudflare secrets in GitHub:** Never store Cloudflare API tokens in GitHub Secrets. `provision.yml` fetches decrypted credentials once via `job_token` and masks them with `::add-mask::`.
- **Migrations-only D1 schema:** Keep all client tables in idempotent SQL files under `migrations/` (never runtime `CREATE TABLE` in API handlers).
- **Centralized Master R2 media:** Free pool accounts never create R2 buckets; client workers route media via `R2_MEDIA_PREFIX` (`sites/{deployment_id}/`) to your single Master R2 bucket.

---

## Prompt 1 — Auto-Detect Repo Structure & Generate `wrangler.template.toml`

Run inside any private client repo in Google AI Studio (customize `<slug>` and `<build_command>` or use the dynamic quick-fill inside **Admin → Setup Docs**):

```text
Inspect this repository ("<slug>") and generate a production-ready wrangler.template.toml at the repository root for Auto Web Delivery's automated Cloudflare Workers provisioning.

Requirements:
1. Inspect package.json, existing wrangler.toml/wrangler.jsonc, and the output of "<build_command>" to auto-detect the real worker_entry, migrations_dir, and build_command.
2. Configure [[d1_databases]] with binding = "DB", migrations_dir = "<migrations_dir>", database_name = "__D1_NAME__", and database_id = "__D1_ID__".
3. Use ONLY these exact placeholders:
   - name = "__WORKER_NAME__"
   - routes = [{ pattern = "__CUSTOM_DOMAIN__/*", zone_name = "__CUSTOM_DOMAIN__" }]
   - database_name = "__D1_NAME__"
   - database_id = "__D1_ID__"
   - [vars] DEPLOYMENT_ID = "__DEPLOYMENT_ID__", R2_MEDIA_PREFIX = "__R2_PREFIX__"
4. Do NOT add [[r2_buckets]] bindings (all client media uses the single Centralized Master R2 bucket under "__R2_PREFIX__").
5. Output ONLY the verified wrangler.template.toml and a 3-line summary of worker_entry, migrations_dir, and build_command.
```

---

## Prompt 2 — Generate Zero-Leak `.github/workflows/provision.yml`

```text
Create .github/workflows/provision.yml in this repository ("<slug>") for zero-leak automated deployment triggered by the Auto Web Delivery Master Control Panel.

Workflow contract:
1. Trigger on workflow_dispatch with 3 string inputs: deployment_id, job_token, and callback_url.
2. Never read CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID from GitHub Secrets.
3. POST to "${{ inputs.callback_url }}/api/internal/deploy-context" with {"deployment_id","job_token"} and immediately mask returned credentials using "::add-mask::".
4. Install dependencies and run "<build_command>".
5. If d1_database_id is empty, run `npx wrangler d1 create "${D1_NAME}"` and capture its UUID. Substitute __WORKER_NAME__, __CUSTOM_DOMAIN__, __D1_NAME__, __D1_ID__, __DEPLOYMENT_ID__, and __R2_PREFIX__ into wrangler.toml, then run `npx wrangler d1 migrations apply "${D1_NAME}" --remote`.
6. Deploy with `npx wrangler deploy`.
7. Always POST final status ("live" or "failed"), d1_database_id, worker_name, and any error message back to "${{ inputs.callback_url }}/api/internal/deploy-complete".
```

---

## Prompt 3 — Convert Runtime Schema Checks to Clean D1 Migrations

```text
Audit this repository ("<slug>") for any runtime CREATE TABLE, ALTER TABLE, or inline schema checks inside API routes or worker startup handlers.

Tasks:
1. Remove all runtime DDL statements from API handlers so Cloudflare Workers run zero schema checks on live requests.
2. Extract all tables, foreign keys, and indexes into clean, idempotent SQLite/D1 SQL migration files inside "<migrations_dir>/0001_init.sql" (using CREATE TABLE IF NOT EXISTS and CREATE INDEX IF NOT EXISTS).
3. Ensure all queries use parameterized D1 `.prepare(...).bind(...)` bindings.
4. Keep migrations compatible with `npx wrangler d1 migrations apply <db> --remote`.
```
