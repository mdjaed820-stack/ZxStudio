/**
 * Cloudflare REST API v4 helper with strict 3-second timeouts via AbortSignal.timeout(3000).
 *
 * Strictly manages DNS Zones on pooled free Cloudflare accounts.
 * NEVER creates R2 buckets on pool accounts — media stays on the Centralized Master R2 bucket.
 */

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const CF_TIMEOUT_MS = 3000;

export interface CloudflareZoneResult {
  zoneId: string;
  name: string;
  status: 'pending' | 'active' | 'moved' | 'deleted' | string;
  nameservers: string[];
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result: T;
}

interface CfZonePayload {
  id: string;
  name: string;
  status: string;
  name_servers?: string[];
}

async function cfRequest<T>(
  path: string,
  apiToken: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${apiToken}`);
  headers.set('Content-Type', 'application/json');

  const response = await fetch(`${CF_API_BASE}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(CF_TIMEOUT_MS),
  });

  const payload = (await response.json()) as CfEnvelope<T>;
  if (!response.ok || !payload.success) {
    const firstError = payload.errors?.[0]?.message ?? `Cloudflare API error (${response.status})`;
    throw new Error(firstError);
  }

  return payload.result;
}

/**
 * Adds a full DNS zone (`POST /zones`) inside a selected free Cloudflare pool account.
 * Call ONLY after payment (TrxID) verification and Best-Fit account selection.
 */
export async function addCloudflareZone(
  apiToken: string,
  cfAccountId: string,
  domainNormalized: string
): Promise<CloudflareZoneResult> {
  const zone = await cfRequest<CfZonePayload>('/zones', apiToken, {
    method: 'POST',
    body: JSON.stringify({
      name: domainNormalized,
      account: { id: cfAccountId },
      type: 'full',
      jump_start: false,
    }),
  });

  return {
    zoneId: zone.id,
    name: zone.name,
    status: zone.status,
    nameservers: Array.isArray(zone.name_servers) ? zone.name_servers : [],
  };
}

/**
 * Fetches assigned Nameservers (NS) for a pending or active zone.
 */
export async function fetchZoneNameservers(
  apiToken: string,
  zoneId: string
): Promise<string[]> {
  const zone = await cfRequest<CfZonePayload>(`/zones/${encodeURIComponent(zoneId)}`, apiToken, {
    method: 'GET',
  });
  return Array.isArray(zone.name_servers) ? zone.name_servers : [];
}

/**
 * Checks whether the buyer has updated their registrar Nameservers and Cloudflare activated the zone.
 */
export async function checkZoneActiveStatus(
  apiToken: string,
  zoneId: string
): Promise<{ active: boolean; status: string; nameservers: string[] }> {
  const zone = await cfRequest<CfZonePayload>(`/zones/${encodeURIComponent(zoneId)}`, apiToken, {
    method: 'GET',
  });

  return {
    active: zone.status === 'active',
    status: zone.status,
    nameservers: Array.isArray(zone.name_servers) ? zone.name_servers : [],
  };
}

/**
 * Deletes an unverified / abandoned pending zone (called by Cron cleanup after 48–72h deadline).
 * Refuses to delete an already-active zone as a safety guard.
 */
export async function deletePendingZone(
  apiToken: string,
  zoneId: string
): Promise<{ deleted: boolean; reason?: string }> {
  const statusCheck = await checkZoneActiveStatus(apiToken, zoneId);
  if (statusCheck.active) {
    return { deleted: false, reason: 'Zone is already active; skipping automatic deletion.' };
  }

  await cfRequest<{ id: string }>(`/zones/${encodeURIComponent(zoneId)}`, apiToken, {
    method: 'DELETE',
  });

  return { deleted: true };
}

/**
 * Explicitly deletes a custom domain zone (`DELETE /zones/{zone_id}`) when a buyer or admin
 * clicks "Remove Domain". Does NOT touch the Worker script, D1 database, or R2 media prefix.
 */
export async function deleteCloudflareZone(
  apiToken: string,
  zoneId: string
): Promise<{ deleted: boolean }> {
  await cfRequest<{ id: string }>(`/zones/${encodeURIComponent(zoneId)}`, apiToken, {
    method: 'DELETE',
  });
  return { deleted: true };
}

/**
 * Fetches the account's `*.workers.dev` subdomain (`GET /accounts/{account_id}/workers/subdomain`)
 * used when deploying free_subdomain Bot Web Apps with `workers_dev = true`.
 */
export async function fetchAccountWorkersSubdomain(
  apiToken: string,
  cfAccountId: string
): Promise<string | null> {
  try {
    const res = await cfRequest<{ subdomain?: string }>(
      `/accounts/${encodeURIComponent(cfAccountId)}/workers/subdomain`,
      apiToken,
      { method: 'GET' }
    );
    return res.subdomain?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}
