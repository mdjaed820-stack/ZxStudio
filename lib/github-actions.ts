/**
 * GitHub Actions workflow_dispatch trigger for ZxStudio provisioning.
 *
 * Passes:
 *   - deployment_id
 *   - job_token (1-time secret whose SHA-256 hash is stored in D1)
 *   - callback_url (Master panel base URL)
 *   - CLOUDFLARE_API_TOKEN (assigned Cloudflare pool/demo account token)
 *   - CLOUDFLARE_ACCOUNT_ID (assigned Cloudflare pool/demo account ID)
 *   - optional d1_database_id & release_tag
 */

export interface DispatchProvisionParams {
  githubToken: string;
  repo: string;          // e.g. "owner-org/topup-buzz-bundle"
  workflowFile: string;  // e.g. "provision.yml"
  ref: string;           // e.g. "main"
  deploymentId: string;
  jobToken: string;
  callbackUrl: string;
  cloudflareApiToken: string;   // Passed as inputs.CLOUDFLARE_API_TOKEN
  cloudflareAccountId: string;  // Passed as inputs.CLOUDFLARE_ACCOUNT_ID
  d1DatabaseId?: string | null; // Existing D1 UUID preserved on updates (never recreates DB)
  releaseTag?: string | null;   // Exact Git tag/branch selected by buyer (passed as inputs.release_tag)
  customDomain?: string | null; // Optional target custom domain or *.jahid.host subdomain
  zoneName?: string | null;     // Optional apex Cloudflare zone name (e.g. jahid.host)
}

const REPO_FORMAT_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WORKFLOW_FILE_REGEX = /^[A-Za-z0-9_.-]+\.ya?ml$/;
const RELEASE_TAG_REGEX = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;

function normalizeCallbackUrl(rawUrl: string): string {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Callback URL is required.');
  }
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProtocol);
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'http:' && !isLocal) {
    parsed.protocol = 'https:';
  }
  return parsed.toString().replace(/\/+$/, '');
}

export interface DispatchProvisionResult {
  ok: boolean;
  status: number;
  strippedInputs: string[];
}

export function parseUnexpectedWorkflowInputs(errText: string): string[] {
  const candidates: string[] = [];

  try {
    const parsed = JSON.parse(errText) as {
      message?: unknown;
      errors?: Array<string | { message?: unknown }>;
    };
    if (typeof parsed?.message === 'string') {
      candidates.push(parsed.message);
    }
    if (Array.isArray(parsed?.errors)) {
      for (const item of parsed.errors) {
        if (typeof item === 'string') {
          candidates.push(item);
        } else if (item && typeof item === 'object' && typeof item.message === 'string') {
          candidates.push(item.message);
        }
      }
    }
  } catch {
    // Non-JSON error body; fall through to raw text parsing
  }

  candidates.push(errText);

  const found = new Set<string>();
  const pattern = /Unexpected inputs provided:\s*(\[[\s\S]*?\])/gi;

  for (const text of candidates) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const rawBracketList = (match[1] ?? '').trim();
      if (!rawBracketList) continue;

      let parsedList: string[] | null = null;
      for (const attempt of [rawBracketList, rawBracketList.replace(/\\"/g, '"')]) {
        try {
          const arr = JSON.parse(attempt);
          if (Array.isArray(arr)) {
            parsedList = arr
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim())
              .filter(Boolean);
            break;
          }
        } catch {
          // Try next normalization or manual split
        }
      }

      if (!parsedList) {
        parsedList = rawBracketList
          .slice(1, -1)
          .split(',')
          .map((part) => part.trim().replace(/^\\?["']|\\?["']$/g, '').trim())
          .filter(Boolean);
      }

      for (const key of parsedList) {
        found.add(key);
      }
    }
    if (found.size > 0) break;
  }

  return Array.from(found);
}

export async function triggerProvisionWorkflow(
  params: DispatchProvisionParams
): Promise<DispatchProvisionResult> {
  if (!REPO_FORMAT_REGEX.test(params.repo)) {
    throw new Error('Invalid GitHub repository format. Expected owner/repo.');
  }
  if (!WORKFLOW_FILE_REGEX.test(params.workflowFile)) {
    throw new Error('Invalid GitHub workflow filename.');
  }

  const cleanGithubToken = typeof params.githubToken === 'string' ? params.githubToken.trim() : '';
  if (!cleanGithubToken) {
    throw new Error('Aborted workflow_dispatch: missing GitHub dispatch token.');
  }

  const cleanCfApiToken = typeof params.cloudflareApiToken === 'string' ? params.cloudflareApiToken.trim() : '';
  const cleanCfAccountId = typeof params.cloudflareAccountId === 'string' ? params.cloudflareAccountId.trim() : '';
  const missingCredentials: string[] = [];
  if (!cleanCfApiToken) missingCredentials.push('CLOUDFLARE_API_TOKEN');
  if (!cleanCfAccountId) missingCredentials.push('CLOUDFLARE_ACCOUNT_ID');
  if (missingCredentials.length > 0) {
    throw new Error(
      `Aborted workflow_dispatch: missing assigned Cloudflare credential field(s): ${missingCredentials.join(', ')}.`
    );
  }

  const normalizedCallback = normalizeCallbackUrl(params.callbackUrl);
  const parsedCallback = new URL(normalizedCallback);
  const isLocalHost =
    parsedCallback.hostname === 'localhost' || parsedCallback.hostname === '127.0.0.1';
  if (parsedCallback.protocol !== 'https:' && !isLocalHost) {
    throw new Error('Callback URL must use HTTPS.');
  }

  const endpoint = `https://api.github.com/repos/${params.repo}/actions/workflows/${encodeURIComponent(
    params.workflowFile
  )}/dispatches`;

  const inputs: Record<string, string> = {
    deployment_id: params.deploymentId,
    job_token: params.jobToken,
    callback_url: normalizedCallback,
    CLOUDFLARE_API_TOKEN: cleanCfApiToken,
    CLOUDFLARE_ACCOUNT_ID: cleanCfAccountId,
  };

  if (params.d1DatabaseId && params.d1DatabaseId.trim()) {
    inputs.d1_database_id = params.d1DatabaseId.trim();
  }

  if (params.releaseTag && params.releaseTag.trim()) {
    const cleanTag = params.releaseTag.trim();
    if (!RELEASE_TAG_REGEX.test(cleanTag)) {
      throw new Error('Invalid release_tag format.');
    }
    inputs.release_tag = cleanTag;
  }

  if (params.customDomain && params.customDomain.trim()) {
    inputs.custom_domain = params.customDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/\.+$/, '');
  }

  if (params.zoneName && params.zoneName.trim()) {
    inputs.zone_name = params.zoneName
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/\.+$/, '');
  }

  const sendDispatch = (payloadInputs: Record<string, string>) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${cleanGithubToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'AutoWebDelivery-ControlPanel/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({
        ref: params.ref || 'main',
        inputs: payloadInputs,
      }),
      signal: AbortSignal.timeout(8000),
    });

  const response = await sendDispatch(inputs);

  if (!response.ok) {
    const errText = await response.text().catch(() => 'GitHub dispatch rejected');

    if (response.status === 422) {
      const unexpectedKeys = parseUnexpectedWorkflowInputs(errText).filter((key) =>
        Object.prototype.hasOwnProperty.call(inputs, key)
      );

      if (unexpectedKeys.length > 0) {
        const retryInputs: Record<string, string> = { ...inputs };
        for (const key of unexpectedKeys) {
          delete retryInputs[key];
        }

        const retryResponse = await sendDispatch(retryInputs);
        if (retryResponse.ok) {
          return {
            ok: true,
            status: retryResponse.status,
            strippedInputs: unexpectedKeys,
          };
        }

        const retryErrText = await retryResponse.text().catch(() => 'GitHub dispatch retry rejected');
        throw new Error(
          `GitHub Actions dispatch retry failed (${retryResponse.status}) after stripping unexpected inputs [${unexpectedKeys.join(', ')}]: ${retryErrText.slice(0, 200)}`
        );
      }
    }

    throw new Error(`GitHub Actions dispatch failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  return { ok: true, status: response.status, strippedInputs: [] };
}

export interface ApkBuildDispatchInputs {
  app_name: string;
  base_url: string;
  brand_key: string;
  logo_url: string;
  package_suffix: string;
}

export interface DispatchApkBuildParams {
  githubToken: string;
  repo: string;
  workflowFile?: string;
  ref?: string;
  inputs: ApkBuildDispatchInputs;
}

export interface ApkArtifactInfo {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  archive_download_url: string;
  download_url: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export interface ApkBuildStatusResult {
  ok: boolean;
  repo: string;
  workflow: string;
  run_id: number | null;
  run_number: number | null;
  name: string | null;
  status: string;
  conclusion: string | null;
  head_branch: string | null;
  head_sha: string | null;
  html_url: string | null;
  run_url: string | null;
  created_at: string | null;
  updated_at: string | null;
  download_url: string | null;
  artifact_download_url: string | null;
  release_download_url: string | null;
  artifacts: ApkArtifactInfo[];
}

export function isValidGithubRepoSlug(repo: string): boolean {
  return REPO_FORMAT_REGEX.test(repo.trim());
}

export async function triggerApkBuildWorkflow(
  params: DispatchApkBuildParams
): Promise<{ ok: boolean; status: number; repo: string; workflow: string; ref: string }> {
  const cleanRepo = params.repo.trim();
  if (!REPO_FORMAT_REGEX.test(cleanRepo)) {
    throw new Error('Invalid GitHub repository format. Expected owner/repo.');
  }

  const workflowFile = (params.workflowFile ?? 'build-apk.yml').trim() || 'build-apk.yml';
  if (!WORKFLOW_FILE_REGEX.test(workflowFile)) {
    throw new Error('Invalid GitHub workflow filename.');
  }

  const cleanGithubToken = typeof params.githubToken === 'string' ? params.githubToken.trim() : '';
  if (!cleanGithubToken) {
    throw new Error('Aborted APK build dispatch: missing GitHub PAT in ZxStudio settings/env.');
  }

  const ref = (params.ref ?? 'main').trim() || 'main';
  const endpoint = `https://api.github.com/repos/${cleanRepo}/actions/workflows/${encodeURIComponent(
    workflowFile
  )}/dispatches`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cleanGithubToken}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ZxStudio-ControlPanel/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({
      ref,
      inputs: {
        app_name: params.inputs.app_name,
        base_url: params.inputs.base_url,
        brand_key: params.inputs.brand_key,
        logo_url: params.inputs.logo_url,
        package_suffix: params.inputs.package_suffix,
      },
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => 'GitHub dispatch rejected');
    throw new Error(`GitHub Actions APK dispatch failed (${response.status}): ${errText.slice(0, 300)}`);
  }

  return { ok: true, status: response.status, repo: cleanRepo, workflow: workflowFile, ref };
}

export async function fetchApkBuildStatus(params: {
  githubToken: string;
  repo: string;
  workflowFile?: string;
  runId?: number | null;
}): Promise<ApkBuildStatusResult> {
  const cleanRepo = params.repo.trim();
  if (!REPO_FORMAT_REGEX.test(cleanRepo)) {
    throw new Error('Invalid GitHub repository format. Expected owner/repo.');
  }

  const workflowFile = (params.workflowFile ?? 'build-apk.yml').trim() || 'build-apk.yml';
  if (!WORKFLOW_FILE_REGEX.test(workflowFile)) {
    throw new Error('Invalid GitHub workflow filename.');
  }

  const cleanGithubToken = typeof params.githubToken === 'string' ? params.githubToken.trim() : '';
  if (!cleanGithubToken) {
    throw new Error('Missing GitHub PAT in ZxStudio settings/env.');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cleanGithubToken}`,
    'User-Agent': 'ZxStudio-ControlPanel/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  type GitHubWorkflowRun = {
    id: number;
    run_number?: number;
    name?: string;
    display_title?: string;
    status?: string;
    conclusion?: string | null;
    head_branch?: string;
    head_sha?: string;
    html_url?: string;
    created_at?: string;
    updated_at?: string;
  };

  let latestRun: GitHubWorkflowRun | null = null;

  if (params.runId && Number.isFinite(params.runId) && params.runId > 0) {
    const runRes = await fetch(
      `https://api.github.com/repos/${cleanRepo}/actions/runs/${Math.trunc(params.runId)}`,
      { method: 'GET', headers, signal: AbortSignal.timeout(10000) }
    );
    if (runRes.status === 404) {
      return {
        ok: true,
        repo: cleanRepo,
        workflow: workflowFile,
        run_id: null,
        run_number: null,
        name: null,
        status: 'not_found',
        conclusion: null,
        head_branch: null,
        head_sha: null,
        html_url: null,
        run_url: null,
        created_at: null,
        updated_at: null,
        download_url: null,
        artifact_download_url: null,
        release_download_url: null,
        artifacts: [],
      };
    }
    if (!runRes.ok) {
      const errText = await runRes.text().catch(() => 'GitHub API error');
      throw new Error(`GitHub Actions run lookup failed (${runRes.status}): ${errText.slice(0, 250)}`);
    }
    latestRun = (await runRes.json()) as GitHubWorkflowRun;
  } else {
    const runsUrl = `https://api.github.com/repos/${cleanRepo}/actions/workflows/${encodeURIComponent(
      workflowFile
    )}/runs?per_page=1`;
    const runsRes = await fetch(runsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
    });

    if (!runsRes.ok) {
      const errText = await runsRes.text().catch(() => 'GitHub API error');
      throw new Error(`GitHub Actions status lookup failed (${runsRes.status}): ${errText.slice(0, 250)}`);
    }

    const runsPayload = (await runsRes.json()) as { workflow_runs?: GitHubWorkflowRun[] };
    latestRun = runsPayload.workflow_runs?.[0] ?? null;
  }

  if (!latestRun) {
    return {
      ok: true,
      repo: cleanRepo,
      workflow: workflowFile,
      run_id: null,
      run_number: null,
      name: null,
      status: 'not_found',
      conclusion: null,
      head_branch: null,
      head_sha: null,
      html_url: null,
      run_url: null,
      created_at: null,
      updated_at: null,
      download_url: null,
      artifact_download_url: null,
      release_download_url: null,
      artifacts: [],
    };
  }

  const artifactsRes = await fetch(
    `https://api.github.com/repos/${cleanRepo}/actions/runs/${latestRun.id}/artifacts?per_page=20`,
    {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
    }
  );

  let artifacts: ApkArtifactInfo[] = [];
  if (artifactsRes.ok) {
    const artifactsPayload = (await artifactsRes.json()) as {
      artifacts?: Array<{
        id: number;
        name: string;
        size_in_bytes: number;
        expired?: boolean;
        archive_download_url: string;
        created_at?: string;
        updated_at?: string;
        expires_at?: string;
      }>;
    };
    artifacts = (artifactsPayload.artifacts ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      size_in_bytes: item.size_in_bytes,
      expired: Boolean(item.expired),
      archive_download_url: item.archive_download_url,
      download_url: item.archive_download_url,
      created_at: item.created_at ?? '',
      updated_at: item.updated_at ?? '',
      expires_at: item.expires_at ?? '',
    }));
  }

  const activeArtifacts = artifacts.filter((a) => !a.expired);
  const preferredArtifact =
    activeArtifacts.find((a) => /\.apk$/i.test(a.name) || /apk/i.test(a.name)) ??
    activeArtifacts[0] ??
    artifacts[0] ??
    null;

  // Also check latest GitHub Release if run succeeded (some APK workflows attach direct .apk assets)
  let releaseDownloadUrl: string | null = null;
  if (latestRun.conclusion === 'success') {
    try {
      const relRes = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (relRes.ok) {
        const relPayload = (await relRes.json()) as {
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };
        const apkAsset = (relPayload.assets ?? []).find(
          (asset) => asset.browser_download_url && /\.apk$/i.test(asset.name ?? '')
        );
        releaseDownloadUrl = apkAsset?.browser_download_url ?? null;
      }
    } catch {
      // Release lookup is optional; artifact URL still returned
    }
  }

  const artifactDownloadUrl = preferredArtifact?.archive_download_url ?? null;
  const primaryDownloadUrl = releaseDownloadUrl ?? artifactDownloadUrl;

  return {
    ok: true,
    repo: cleanRepo,
    workflow: workflowFile,
    run_id: latestRun.id,
    run_number: latestRun.run_number ?? null,
    name: latestRun.display_title ?? latestRun.name ?? null,
    status: latestRun.status ?? 'unknown',
    conclusion: latestRun.conclusion ?? null,
    head_branch: latestRun.head_branch ?? null,
    head_sha: latestRun.head_sha ?? null,
    html_url: latestRun.html_url ?? null,
    run_url: latestRun.html_url ?? null,
    created_at: latestRun.created_at ?? null,
    updated_at: latestRun.updated_at ?? null,
    download_url: primaryDownloadUrl,
    artifact_download_url: artifactDownloadUrl,
    release_download_url: releaseDownloadUrl,
    artifacts,
  };
}

export interface WorkflowWorkersUrlLookupResult {
  ok: boolean;
  found: boolean;
  run_id: number | null;
  status: string | null;
  conclusion: string | null;
  html_url: string | null;
  workers_dev_url: string | null;
  worker_name: string | null;
  error?: string;
}

const ANSI_ESCAPE_REGEX = /\u001b\[[0-9;?]*[ -/]*[@-~]|\x1b\[[0-9;]*[a-zA-Z]/g;
const WORKERS_DEV_URL_REGEX =
  /https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.workers\.dev(?![a-z0-9.-])/gi;

const PLACEHOLDER_WORKER_NAMES = new Set([
  'your-worker',
  'my-worker',
  'example-worker',
  'example',
  'worker',
  'placeholder',
  'real-worker',
  'demo-worker',
]);

const PLACEHOLDER_ACCOUNT_SUBDOMAINS = new Set([
  'your-subdomain',
  'your-account',
  'account',
  'example',
  'edge-pool',
  'subdomain',
]);

export function extractWorkersDevUrlFromText(rawText: string): {
  workersDevUrl: string | null;
  workerName: string | null;
} {
  if (!rawText) {
    return { workersDevUrl: null, workerName: null };
  }
  const clean = rawText.replace(ANSI_ESCAPE_REGEX, '');
  let lastValidUrl: string | null = null;
  let lastWorkerName: string | null = null;
  WORKERS_DEV_URL_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = WORKERS_DEV_URL_REGEX.exec(clean)) !== null) {
    const workerPart = (match[1] ?? '').trim().toLowerCase();
    const accountPart = (match[2] ?? '').trim().toLowerCase();
    if (!workerPart || !accountPart) continue;
    if (PLACEHOLDER_WORKER_NAMES.has(workerPart)) continue;
    if (PLACEHOLDER_ACCOUNT_SUBDOMAINS.has(accountPart)) continue;

    lastWorkerName = workerPart;
    lastValidUrl = `https://${workerPart}.${accountPart}.workers.dev`;
  }

  return { workersDevUrl: lastValidUrl, workerName: lastWorkerName };
}

function buildGithubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'ZxStudio-ControlPanel/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function fetchGithubJobLogsText(
  repo: string,
  jobId: number,
  headers: Record<string, string>
): Promise<string | null> {
  const endpoint = `https://api.github.com/repos/${repo}/actions/jobs/${jobId}/logs`;
  try {
    const initialRes = await fetch(endpoint, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });

    if (initialRes.status >= 300 && initialRes.status < 400) {
      const redirectLocation = initialRes.headers.get('location');
      if (!redirectLocation) return null;
      // Follow Azure Blob / CDN signed URL without forwarding the GitHub Bearer token
      const signedRes = await fetch(redirectLocation, {
        method: 'GET',
        signal: AbortSignal.timeout(15000),
      });
      if (!signedRes.ok) return null;
      return await signedRes.text();
    }

    if (initialRes.ok) {
      return await initialRes.text();
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchWorkflowRunAndExtractWorkersUrl(params: {
  githubToken: string;
  repo: string;
  workflowFile?: string | null;
  ref?: string | null;
  dispatchedAfterMs?: number;
  runId?: number | null;
  extractLogsOnSuccess?: boolean;
}): Promise<WorkflowWorkersUrlLookupResult> {
  const cleanRepo = (params.repo ?? '').trim();
  if (!REPO_FORMAT_REGEX.test(cleanRepo)) {
    return {
      ok: false,
      found: false,
      run_id: null,
      status: null,
      conclusion: null,
      html_url: null,
      workers_dev_url: null,
      worker_name: null,
      error: 'Invalid GitHub repository format.',
    };
  }

  const cleanToken = (params.githubToken ?? '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      found: false,
      run_id: null,
      status: null,
      conclusion: null,
      html_url: null,
      workers_dev_url: null,
      worker_name: null,
      error: 'Missing GitHub dispatch token.',
    };
  }

  const workflowFile = (params.workflowFile ?? 'provision.yml').trim() || 'provision.yml';
  const headers = buildGithubHeaders(cleanToken);

  type GhRun = {
    id: number;
    status?: string;
    conclusion?: string | null;
    html_url?: string;
    head_branch?: string;
    created_at?: string;
    event?: string;
  };

  let matchedRun: GhRun | null = null;

  try {
    if (params.runId && Number.isFinite(params.runId) && params.runId > 0) {
      const res = await fetch(
        `https://api.github.com/repos/${cleanRepo}/actions/runs/${Math.trunc(params.runId)}`,
        { method: 'GET', headers, signal: AbortSignal.timeout(8000) }
      );
      if (res.ok) {
        matchedRun = (await res.json()) as GhRun;
      }
    } else {
      const workflowCandidates = Array.from(
        new Set([workflowFile, 'provision.yml'].filter((w) => WORKFLOW_FILE_REGEX.test(w)))
      );

      for (const wf of workflowCandidates) {
        const branchQuery = params.ref?.trim() ? `&branch=${encodeURIComponent(params.ref.trim())}` : '';
        const runsRes = await fetch(
          `https://api.github.com/repos/${cleanRepo}/actions/workflows/${encodeURIComponent(wf)}/runs?per_page=10${branchQuery}`,
          { method: 'GET', headers, signal: AbortSignal.timeout(8000) }
        );
        if (!runsRes.ok) continue;

        const payload = (await runsRes.json().catch(() => ({}))) as { workflow_runs?: GhRun[] };
        const runs = Array.isArray(payload.workflow_runs) ? payload.workflow_runs : [];
        if (runs.length === 0) continue;

        if (params.dispatchedAfterMs && Number.isFinite(params.dispatchedAfterMs)) {
          const floorMs = params.dispatchedAfterMs - 20_000;
          const postDispatch = runs.filter((r) => {
            const createdMs = r.created_at ? Date.parse(r.created_at) : 0;
            return Number.isFinite(createdMs) && createdMs >= floorMs;
          });
          if (postDispatch.length > 0) {
            matchedRun =
              postDispatch.find((r) => r.event === 'workflow_dispatch') ??
              postDispatch[postDispatch.length - 1] ??
              postDispatch[0];
          }
        } else {
          matchedRun =
            runs.find((r) => r.status === 'completed' && r.conclusion === 'success') ??
            runs[0] ??
            null;
        }

        if (matchedRun) break;
      }
    }
  } catch (err) {
    return {
      ok: false,
      found: false,
      run_id: null,
      status: null,
      conclusion: null,
      html_url: null,
      workers_dev_url: null,
      worker_name: null,
      error: err instanceof Error ? err.message : 'GitHub Actions run lookup failed.',
    };
  }

  if (!matchedRun) {
    return {
      ok: true,
      found: false,
      run_id: null,
      status: null,
      conclusion: null,
      html_url: null,
      workers_dev_url: null,
      worker_name: null,
    };
  }

  const runStatus = matchedRun.status ?? null;
  const runConclusion = matchedRun.conclusion ?? null;
  const shouldExtractLogs =
    params.extractLogsOnSuccess !== false &&
    runStatus === 'completed' &&
    runConclusion === 'success';

  let workersDevUrl: string | null = null;
  let workerName: string | null = null;

  if (shouldExtractLogs) {
    try {
      const jobsRes = await fetch(
        `https://api.github.com/repos/${cleanRepo}/actions/runs/${matchedRun.id}/jobs?per_page=20`,
        { method: 'GET', headers, signal: AbortSignal.timeout(8000) }
      );
      if (jobsRes.ok) {
        const jobsPayload = (await jobsRes.json().catch(() => ({}))) as {
          jobs?: Array<{ id: number; name?: string; status?: string; conclusion?: string | null }>;
        };
        const jobs = Array.isArray(jobsPayload.jobs) ? [...jobsPayload.jobs] : [];
        // Prioritize jobs whose name mentions deploy / provision / worker, scanning newest/deploy jobs first
        jobs.sort((a, b) => {
          const score = (name?: string) =>
            /deploy|worker|provision|publish|edge/i.test(name ?? '') ? 1 : 0;
          return score(b.name) - score(a.name);
        });

        for (const job of jobs) {
          if (!job?.id) continue;
          const logText = await fetchGithubJobLogsText(cleanRepo, job.id, headers);
          if (!logText) continue;
          const extracted = extractWorkersDevUrlFromText(logText);
          if (extracted.workersDevUrl) {
            workersDevUrl = extracted.workersDevUrl;
            workerName = extracted.workerName;
            break;
          }
        }
      }
    } catch {
      // Non-fatal job log extraction failure; caller can still fall back to CF API / stored URL
    }
  }

  return {
    ok: true,
    found: true,
    run_id: matchedRun.id,
    status: runStatus,
    conclusion: runConclusion,
    html_url: matchedRun.html_url ?? null,
    workers_dev_url: workersDevUrl,
    worker_name: workerName,
  };
}

export async function pollWorkflowCompletionAndWorkersUrl(params: {
  githubToken: string;
  repo: string;
  workflowFile?: string | null;
  ref?: string | null;
  dispatchedAfterMs: number;
  initialDelayMs?: number;
  pollIntervalMs?: number;
  maxAttempts?: number;
}): Promise<WorkflowWorkersUrlLookupResult> {
  const initialDelay = params.initialDelayMs ?? 8000;
  const pollInterval = params.pollIntervalMs ?? 8000;
  const maxAttempts = params.maxAttempts ?? 24;

  if (initialDelay > 0) {
    await new Promise((resolve) => setTimeout(resolve, initialDelay));
  }

  let trackedRunId: number | null = null;
  let lastResult: WorkflowWorkersUrlLookupResult = {
    ok: true,
    found: false,
    run_id: null,
    status: null,
    conclusion: null,
    html_url: null,
    workers_dev_url: null,
    worker_name: null,
  };

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    lastResult = await fetchWorkflowRunAndExtractWorkersUrl({
      githubToken: params.githubToken,
      repo: params.repo,
      workflowFile: params.workflowFile,
      ref: params.ref,
      dispatchedAfterMs: params.dispatchedAfterMs,
      runId: trackedRunId,
      extractLogsOnSuccess: true,
    });

    if (lastResult.found && lastResult.run_id && !trackedRunId) {
      trackedRunId = lastResult.run_id;
    }

    if (lastResult.found && lastResult.status === 'completed') {
      return lastResult;
    }

    if (attempt < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }
  }

  return lastResult;
}


