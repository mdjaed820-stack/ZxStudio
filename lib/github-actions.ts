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

export async function triggerProvisionWorkflow(params: DispatchProvisionParams): Promise<{ ok: boolean; status: number }> {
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

  const response = await fetch(endpoint, {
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
      inputs,
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => 'GitHub dispatch rejected');
    throw new Error(`GitHub Actions dispatch failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  return { ok: true, status: response.status };
}
