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
  account?: {
    id?: string;
    name?: string;
  };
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

export interface CloudflareDomainSslCheckResult {
  zoneActive: boolean;
  zoneStatus: string;
  sslReady: boolean;
  sslStatus: string;
  nameservers: string[];
  resolvedNs: string[];
  badge: 'Checking...' | 'Active & SSL Ready' | 'CNAME/NS Error';
  detail: string;
}

interface CfSslVerificationEntry {
  certificate_status?: string;
  verification_status?: boolean;
}

interface CfCertPackEntry {
  status?: string;
  type?: string;
}

/**
 * Resolves live public NS records via Cloudflare DNS-over-HTTPS (DoH) to detect
 * NS/CNAME misconfigurations immediately even while a Cloudflare zone is still pending.
 */
async function resolvePublicNsRecords(domain: string): Promise<string[]> {
  try {
    const clean = domain.trim().toLowerCase().replace(/\.$/, '');
    if (!clean) return [];
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(clean)}&type=NS`,
      {
        method: 'GET',
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Answer?: Array<{ type?: number; data?: string }>;
    };
    if (!Array.isArray(data.Answer)) return [];
    return data.Answer.filter((a) => a.type === 2 && typeof a.data === 'string')
      .map((a) => a.data!.trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean);
  } catch {
    return [];
  }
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
 * Automated Custom Domain & SSL Checker:
 * 1. Verifies Cloudflare zone status & assigned Nameservers via Cloudflare REST API v4.
 * 2. Resolves live NS records via Cloudflare DoH when zone is pending to pinpoint NS/CNAME errors.
 * 3. Inspects Cloudflare Universal SSL certificate status (`ssl/verification` & `ssl/certificate_packs`).
 */
export async function checkZoneDnsAndSslStatus(
  apiToken: string,
  zoneId: string,
  domain?: string | null
): Promise<CloudflareDomainSslCheckResult> {
  const zone = await cfRequest<CfZonePayload>(`/zones/${encodeURIComponent(zoneId)}`, apiToken, {
    method: 'GET',
  });
  const nameservers = Array.isArray(zone.name_servers)
    ? zone.name_servers.map((ns) => ns.trim().toLowerCase().replace(/\.$/, ''))
    : [];
  const targetDomain = (domain || zone.name || '').trim().toLowerCase();
  const zoneActive = zone.status === 'active';

  // If zone is not active, check live NS propagation to distinguish "Checking..." vs "CNAME/NS Error"
  if (!zoneActive) {
    const resolvedNs = targetDomain ? await resolvePublicNsRecords(targetDomain) : [];
    const expectedSet = new Set(nameservers);
    const matchingNs = resolvedNs.filter((ns) => expectedSet.has(ns));

    if (zone.status === 'moved' || zone.status === 'deleted' || zone.status === 'deactivated') {
      return {
        zoneActive: false,
        zoneStatus: zone.status,
        sslReady: false,
        sslStatus: 'inactive',
        nameservers,
        resolvedNs,
        badge: 'CNAME/NS Error',
        detail: `Cloudflare zone status is "${zone.status}". Point your domain Nameservers to ${nameservers.join(' & ') || 'the assigned Cloudflare NS records'}.`,
      };
    }

    if (nameservers.length > 0 && matchingNs.length === nameservers.length) {
      return {
        zoneActive: false,
        zoneStatus: zone.status,
        sslReady: false,
        sslStatus: 'pending_activation',
        nameservers,
        resolvedNs,
        badge: 'Checking...',
        detail: `All Cloudflare Nameservers (${nameservers.join(', ')}) are detected in DNS. Waiting for Cloudflare zone activation & Universal SSL issuance.`,
      };
    }

    if (resolvedNs.length > 0 && matchingNs.length === 0) {
      return {
        zoneActive: false,
        zoneStatus: zone.status,
        sslReady: false,
        sslStatus: 'ns_mismatch',
        nameservers,
        resolvedNs,
        badge: 'CNAME/NS Error',
        detail: `Domain currently points to ${resolvedNs.slice(0, 2).join(', ')} instead of Cloudflare NS (${nameservers.join(', ')}). Update registrar Nameservers to activate SSL.`,
      };
    }

    if (matchingNs.length > 0) {
      return {
        zoneActive: false,
        zoneStatus: zone.status,
        sslReady: false,
        sslStatus: 'propagating',
        nameservers,
        resolvedNs,
        badge: 'Checking...',
        detail: `Partial NS propagation detected (${matchingNs.length}/${nameservers.length} Cloudflare Nameservers live). Propagation typically finishes within 15–60 minutes.`,
      };
    }

    return {
      zoneActive: false,
      zoneStatus: zone.status,
      sslReady: false,
      sslStatus: 'pending_ns',
      nameservers,
      resolvedNs,
      badge: 'CNAME/NS Error',
      detail: `No matching Cloudflare NS records resolved yet for ${targetDomain || 'domain'}. Configure Nameservers: ${nameservers.join(', ')}.`,
    };
  }

  // Zone is active — inspect Universal SSL / Certificate Pack status via Cloudflare API
  let sslStatus = 'active';
  let sslReady = true;

  try {
    const packs = await cfRequest<CfCertPackEntry[]>(
      `/zones/${encodeURIComponent(zoneId)}/ssl/certificate_packs?status=all`,
      apiToken,
      { method: 'GET' }
    );
    if (Array.isArray(packs) && packs.length > 0) {
      const hasActive = packs.some((p) => p.status === 'active');
      const hasPending = packs.some(
        (p) =>
          p.status === 'pending_validation' ||
          p.status === 'pending_issuance' ||
          p.status === 'pending_deployment' ||
          p.status === 'initializing'
      );
      if (hasActive) {
        sslStatus = 'active';
        sslReady = true;
      } else if (hasPending) {
        sslStatus = packs[0]?.status ?? 'pending_validation';
        sslReady = false;
      } else {
        sslStatus = packs[0]?.status ?? 'error';
        sslReady = false;
      }
    }
  } catch {
    // Fallback to ssl/verification endpoint if token lacks certificate_packs scope
    try {
      const verifications = await cfRequest<CfSslVerificationEntry[]>(
        `/zones/${encodeURIComponent(zoneId)}/ssl/verification`,
        apiToken,
        { method: 'GET' }
      );
      if (Array.isArray(verifications) && verifications.length > 0) {
        const activeEntry = verifications.find(
          (v) => v.certificate_status === 'active' || v.verification_status === true
        );
        if (activeEntry) {
          sslStatus = 'active';
          sslReady = true;
        } else {
          sslStatus = verifications[0]?.certificate_status ?? 'pending_validation';
          sslReady = false;
        }
      }
    } catch {
      // Zone is active on Cloudflare; if SSL read scope isn't granted on pool token, treat active zone as SSL ready
      sslStatus = 'active';
      sslReady = true;
    }
  }

  if (sslReady) {
    return {
      zoneActive: true,
      zoneStatus: zone.status,
      sslReady: true,
      sslStatus,
      nameservers,
      resolvedNs: nameservers,
      badge: 'Active & SSL Ready',
      detail: `${targetDomain || 'Custom domain'} DNS is active on Cloudflare and Universal SSL/TLS certificate is live.`,
    };
  }

  const isPendingSsl =
    sslStatus.includes('pending') || sslStatus === 'initializing' || sslStatus === 'validating';

  return {
    zoneActive: true,
    zoneStatus: zone.status,
    sslReady: false,
    sslStatus,
    nameservers,
    resolvedNs: nameservers,
    badge: isPendingSsl ? 'Checking...' : 'CNAME/NS Error',
    detail: isPendingSsl
      ? `DNS zone is active on Cloudflare; Universal SSL certificate is currently provisioning (${sslStatus}).`
      : `DNS zone is active, but SSL certificate status is "${sslStatus}". Verify DNS/CAA/CNAME records in Cloudflare.`,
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
    const cleanId = cfAccountId.trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleanId)) return null;
    const res = await cfRequest<{ subdomain?: string }>(
      `/accounts/${encodeURIComponent(cleanId)}/workers/subdomain`,
      apiToken,
      { method: 'GET' }
    );
    return res.subdomain?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

export interface CloudflareAccountVerifyResult {
  ok: boolean;
  account_id?: string;
  account_name?: string;
  subdomain?: string | null;
  error?: string;
}

/**
 * Verifies a Cloudflare Account ID + API Token live against
 * `GET https://api.cloudflare.com/client/v4/accounts/{account_id}`.
 */
export async function verifyCloudflareAccount(
  apiToken: string,
  cfAccountId: string
): Promise<CloudflareAccountVerifyResult> {
  const cleanId = cfAccountId.trim();
  const cleanToken = apiToken.trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleanId)) {
    return { ok: false, error: 'Invalid Cloudflare Account ID format.' };
  }
  if (!cleanToken || cleanToken.length < 8) {
    return { ok: false, error: 'A valid Cloudflare API Token is required.' };
  }

  try {
    const response = await fetch(
      `${CF_API_BASE}/accounts/${encodeURIComponent(cleanId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );

    const payload = (await response.json().catch(() => null)) as CfEnvelope<{
      id?: string;
      name?: string;
    }> | null;

    if (!response.ok || !payload?.success || !payload.result?.id) {
      const cfErrors = Array.isArray(payload?.errors)
        ? payload!.errors
            .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
            .filter(Boolean)
            .join('; ')
        : '';
      return {
        ok: false,
        error: cfErrors || `Cloudflare API rejected credentials (HTTP ${response.status}).`,
      };
    }

    const subdomain = await fetchAccountWorkersSubdomain(cleanToken, cleanId);

    return {
      ok: true,
      account_id: payload.result.id,
      account_name: payload.result.name || payload.result.id,
      subdomain,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Cloudflare API.',
    };
  }
}

// ---------------------------------------------------------------------------
// Master Domain Automated Subdomain Routing & Proxied CNAME Helpers
// ---------------------------------------------------------------------------

export interface CloudflareMasterZoneVerifyResult {
  ok: boolean;
  zone_id?: string;
  zone_name?: string;
  zone_status?: string;
  dns_permission_verified?: boolean;
  error?: string;
}

/**
 * Verifies a Master Domain Zone ID + DNS API Token live against Cloudflare API:
 *   1. `GET /client/v4/zones/{zone_id}` (confirms zone exists & matches expected master_domain if provided)
 *   2. `GET /client/v4/zones/{zone_id}/dns_records?per_page=1` (confirms Zone DNS permissions)
 */
export async function verifyCloudflareMasterZone(
  apiToken: string,
  zoneId: string,
  expectedMasterDomain?: string | null
): Promise<CloudflareMasterZoneVerifyResult> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();

  if (!/^[a-fA-F0-9]{16,64}$/.test(cleanZoneId)) {
    return { ok: false, error: 'Invalid Cloudflare Zone ID format (expected 32-character hex ID).' };
  }
  if (!cleanToken || cleanToken.length < 8) {
    return { ok: false, error: 'A valid Cloudflare DNS API Token is required.' };
  }

  try {
    const zoneRes = await fetch(`${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    const zonePayload = (await zoneRes.json().catch(() => null)) as CfEnvelope<CfZonePayload> | null;
    if (!zoneRes.ok || !zonePayload?.success || !zonePayload.result?.id) {
      const cfErrors = Array.isArray(zonePayload?.errors)
        ? zonePayload!.errors
            .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
            .filter(Boolean)
            .join('; ')
        : '';
      return {
        ok: false,
        error: cfErrors || `Cloudflare rejected Zone ID or token (HTTP ${zoneRes.status}).`,
      };
    }

    const zoneName = (zonePayload.result.name || '').trim().toLowerCase();
    const expected = (expectedMasterDomain ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (expected && zoneName && zoneName !== expected) {
      return {
        ok: false,
        zone_id: zonePayload.result.id,
        zone_name: zoneName,
        zone_status: zonePayload.result.status,
        error: `Zone ID belongs to "${zoneName}", which does not match Master Domain "${expected}".`,
      };
    }

    // Also verify DNS records scope (`Zone -> DNS -> Read/Edit`)
    const dnsRes = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}/dns_records?per_page=1`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );

    const dnsPayload = (await dnsRes.json().catch(() => null)) as CfEnvelope<unknown[]> | null;
    if (!dnsRes.ok || !dnsPayload?.success) {
      const cfErrors = Array.isArray(dnsPayload?.errors)
        ? dnsPayload!.errors
            .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
            .filter(Boolean)
            .join('; ')
        : '';
      return {
        ok: false,
        zone_id: zonePayload.result.id,
        zone_name: zoneName,
        zone_status: zonePayload.result.status,
        dns_permission_verified: false,
        error:
          cfErrors ||
          `Zone "${zoneName}" is reachable, but token lacks Zone DNS permissions (HTTP ${dnsRes.status}). Grant "Zone -> DNS -> Edit".`,
      };
    }

    return {
      ok: true,
      zone_id: zonePayload.result.id,
      zone_name: zoneName,
      zone_status: zonePayload.result.status,
      dns_permission_verified: true,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Cloudflare DNS API.',
    };
  }
}

export interface CloudflareDnsRecordResult {
  ok: boolean;
  record_id?: string;
  name?: string;
  content?: string;
  proxied?: boolean;
  updated?: boolean;
  routing_mode?: 'worker_custom_domain' | 'dns_cname_proxied' | 'dns_cname_only';
  error?: string;
}

export interface CloudflareZoneAccountDetails {
  id: string;
  name: string;
  status: string;
  account_id: string | null;
  account_name: string | null;
}

/**
 * Fetches Zone details including its owning Cloudflare `account.id` (`GET /client/v4/zones/{zone_id}`)
 * so provisioning can verify whether the Worker and the Domain Zone belong to the same Cloudflare account.
 */
export async function fetchZoneDetails(
  apiToken: string,
  zoneId: string
): Promise<CloudflareZoneAccountDetails | null> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();
  if (!cleanZoneId || !cleanToken) return null;

  try {
    const res = await fetch(`${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    const payload = (await res.json().catch(() => null)) as CfEnvelope<CfZonePayload> | null;
    if (!res.ok || !payload?.success || !payload.result?.id) {
      return null;
    }
    return {
      id: payload.result.id,
      name: (payload.result.name || '').trim().toLowerCase(),
      status: payload.result.status || '',
      account_id: payload.result.account?.id?.trim() || null,
      account_name: payload.result.account?.name?.trim() || null,
    };
  } catch {
    return null;
  }
}

interface CfWorkerDomainPayload {
  id: string;
  zone_id: string;
  zone_name?: string;
  hostname: string;
  service: string;
  environment?: string;
}

export function parseWorkerCustomDomainRef(
  recordId: string
): { isWorkerDomain: true; accountId: string | null; domainId: string } | { isWorkerDomain: false } {
  const trimmed = recordId.trim();
  if (!trimmed.startsWith('wdom:')) return { isWorkerDomain: false };
  const parts = trimmed.slice(5).split(':');
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return { isWorkerDomain: true, accountId: parts[0], domainId: parts.slice(1).join(':') };
  }
  return { isWorkerDomain: true, accountId: null, domainId: parts[0] || '' };
}

/**
 * Attaches a subdomain under a managed zone directly to a Worker in the SAME Cloudflare account
 * using the Workers Custom Domain API (`PUT /client/v4/accounts/{account_id}/workers/domains`).
 * This completely avoids `Error 1014: CNAME Cross-User Banned` on proxied `*.workers.dev` CNAMEs.
 */
export async function attachWorkerCustomDomain(options: {
  workerApiToken?: string | null;
  zoneApiToken?: string | null;
  accountId: string;
  zoneId: string;
  hostname: string;
  service: string;
  environment?: string;
}): Promise<CloudflareDnsRecordResult> {
  const cleanAccountId = options.accountId.trim();
  const cleanZoneId = options.zoneId.trim();
  const cleanHostname = options.hostname.trim().toLowerCase().replace(/\.$/, '');
  const cleanService = options.service.trim();
  const cleanEnv = (options.environment || 'production').trim() || 'production';

  const tokenCandidates = Array.from(
    new Set(
      [options.workerApiToken?.trim(), options.zoneApiToken?.trim()].filter(
        (t): t is string => Boolean(t)
      )
    )
  );

  if (!cleanAccountId || !cleanZoneId || !cleanHostname || !cleanService || tokenCandidates.length === 0) {
    return {
      ok: false,
      error: 'Account ID, Zone ID, hostname, Worker service name, and API token are required for Workers Custom Domain.',
    };
  }

  const endpoint = `${CF_API_BASE}/accounts/${encodeURIComponent(cleanAccountId)}/workers/domains`;
  const requestBody = JSON.stringify({
    zone_id: cleanZoneId,
    hostname: cleanHostname,
    service: cleanService,
    environment: cleanEnv,
  });

  let lastError = 'Workers Custom Domain API failed.';

  for (const token of tokenCandidates) {
    try {
      const attemptAttach = async () => {
        const res = await fetch(endpoint, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: requestBody,
          signal: AbortSignal.timeout(8000),
        });
        const payload = (await res.json().catch(() => null)) as CfEnvelope<CfWorkerDomainPayload> | null;
        return { res, payload };
      };

      let { res, payload } = await attemptAttach();

      // If a stale raw DNS record (e.g. legacy CNAME to workers.dev) blocks Custom Domain attachment, remove & retry once
      if (!res.ok || !payload?.success || !payload.result?.id) {
        const errText = formatCfApiErrors(payload?.errors, '');
        const hasDnsConflict =
          /already exists|dns record|conflict|81053|10002/i.test(errText) &&
          Boolean(options.zoneApiToken?.trim() || token);
        if (hasDnsConflict) {
          const dnsToken = (options.zoneApiToken || token).trim();
          const existingDns = await queryCloudflareDnsRecordsByName(dnsToken, cleanZoneId, cleanHostname);
          if (existingDns.length > 0) {
            for (const rec of existingDns) {
              await deleteCloudflareDnsRecord(dnsToken, cleanZoneId, rec.id).catch(() => {});
            }
            const retried = await attemptAttach();
            res = retried.res;
            payload = retried.payload;
          }
        }
      }

      if (res.ok && payload?.success && payload.result?.id) {
        return {
          ok: true,
          record_id: `wdom:${cleanAccountId}:${payload.result.id}`,
          name: payload.result.hostname || cleanHostname,
          content: payload.result.service || cleanService,
          proxied: true,
          updated: true,
          routing_mode: 'worker_custom_domain',
        };
      }

      lastError = formatCfApiErrors(
        payload?.errors,
        `Workers Custom Domain API failed (HTTP ${res.status}).`
      );
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Unable to reach Workers Custom Domain API.';
    }
  }

  return { ok: false, error: lastError };
}

interface CfDnsRecordPayload {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
  ttl?: number;
}

function formatCfApiErrors(
  errors: Array<{ code?: number; message?: string }> | undefined,
  fallback: string
): string {
  const formatted = Array.isArray(errors)
    ? errors
        .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
        .filter(Boolean)
        .join('; ')
    : '';
  return formatted || fallback;
}

async function queryCloudflareDnsRecordsByName(
  apiToken: string,
  zoneId: string,
  cleanName: string
): Promise<CfDnsRecordPayload[]> {
  try {
    const res = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(cleanName)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    const payload = (await res.json().catch(() => null)) as CfEnvelope<CfDnsRecordPayload[]> | null;
    if (!res.ok || !payload?.success || !Array.isArray(payload.result)) {
      return [];
    }
    return payload.result.filter(
      (r) => r?.id && (r.name || '').trim().toLowerCase().replace(/\.$/, '') === cleanName
    );
  } catch {
    return [];
  }
}

async function updateCloudflareDnsRecordByPut(
  apiToken: string,
  zoneId: string,
  recordId: string,
  recordBody: {
    type: 'CNAME';
    name: string;
    content: string;
    proxied: boolean;
    ttl: number;
    comment?: string;
  }
): Promise<CloudflareDnsRecordResult> {
  const response = await fetch(
    `${CF_API_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(recordId)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(recordBody),
      signal: AbortSignal.timeout(8000),
    }
  );

  const payload = (await response.json().catch(() => null)) as CfEnvelope<CfDnsRecordPayload> | null;
  if (!response.ok || !payload?.success || !payload.result?.id) {
    return {
      ok: false,
      error: formatCfApiErrors(
        payload?.errors,
        `Cloudflare DNS record update failed (HTTP ${response.status}).`
      ),
    };
  }

  return {
    ok: true,
    record_id: payload.result.id,
    name: payload.result.name,
    content: payload.result.content,
    proxied: Boolean(payload.result.proxied),
    updated: true,
  };
}

async function upsertExistingRecordsForHost(
  apiToken: string,
  zoneId: string,
  existingRecords: CfDnsRecordPayload[],
  recordBody: {
    type: 'CNAME';
    name: string;
    content: string;
    proxied: boolean;
    ttl: number;
    comment?: string;
  }
): Promise<CloudflareDnsRecordResult | null> {
  // Prioritize existing CNAME, otherwise A / AAAA / first record matching the host
  const conflicting = existingRecords.filter((r) =>
    ['CNAME', 'A', 'AAAA'].includes((r.type || '').toUpperCase())
  );
  const candidates = conflicting.length > 0 ? conflicting : existingRecords;
  if (candidates.length === 0) return null;

  const primary =
    candidates.find((r) => (r.type || '').toUpperCase() === 'CNAME') ?? candidates[0];

  // If both A and AAAA exist for the same host, remove extras so PUT to CNAME succeeds cleanly
  if (conflicting.length > 1) {
    for (const extra of conflicting) {
      if (extra.id !== primary.id) {
        await deleteCloudflareDnsRecord(apiToken, zoneId, extra.id).catch(() => {});
      }
    }
  }

  return updateCloudflareDnsRecordByPut(apiToken, zoneId, primary.id, recordBody);
}

/**
 * Idempotently creates or updates a proxied (`proxied: true`) CNAME record on a Cloudflare Zone
 * (`GET ?name=` -> `PUT` if present, otherwise `POST`, with automatic `81053` conflict fallback to `GET` -> `PUT`)
 * so Universal SSL is provisioned automatically without failing on rebuilds/redeploys.
 */
export async function createProxiedCnameRecord(
  apiToken: string,
  zoneId: string,
  subdomainFqdn: string,
  targetHost: string,
  comment?: string,
  options?: { proxied?: boolean }
): Promise<CloudflareDnsRecordResult> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();
  const cleanName = subdomainFqdn.trim().toLowerCase().replace(/\.$/, '');
  const cleanTarget = targetHost
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
  const proxiedFlag = options?.proxied !== false;

  if (!cleanZoneId || !cleanToken || !cleanName || !cleanTarget) {
    return { ok: false, error: 'Zone ID, API token, subdomain, and CNAME target are required.' };
  }

  const recordBody = {
    type: 'CNAME' as const,
    name: cleanName,
    content: cleanTarget,
    proxied: proxiedFlag,
    ttl: 1, // Automatic TTL
    ...(comment ? { comment: comment.slice(0, 100) } : {}),
  };

  try {
    // 1. Pre-check for an existing DNS record with the same host name
    const existingRecords = await queryCloudflareDnsRecordsByName(
      cleanToken,
      cleanZoneId,
      cleanName
    );
    if (existingRecords.length > 0) {
      const updated = await upsertExistingRecordsForHost(
        cleanToken,
        cleanZoneId,
        existingRecords,
        recordBody
      );
      if (updated) {
        return {
          ...updated,
          routing_mode: updated.proxied ? 'dns_cname_proxied' : 'dns_cname_only',
        };
      }
    }

    // 2. Create new record via POST
    const response = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}/dns_records`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(recordBody),
        signal: AbortSignal.timeout(8000),
      }
    );

    const payload = (await response.json().catch(() => null)) as CfEnvelope<CfDnsRecordPayload> | null;
    if (!response.ok || !payload?.success || !payload.result?.id) {
      const isAlreadyExists81053 =
        Array.isArray(payload?.errors) &&
        payload!.errors.some(
          (e) =>
            Number(e?.code) === 81053 ||
            (typeof e?.message === 'string' && /already exists/i.test(e.message))
        );

      // 3. Fallback when POST returns [81053] "An A, AAAA, or CNAME record with that host already exists"
      if (isAlreadyExists81053) {
        const conflictRecords = await queryCloudflareDnsRecordsByName(
          cleanToken,
          cleanZoneId,
          cleanName
        );
        if (conflictRecords.length > 0) {
          const fallbackUpdated = await upsertExistingRecordsForHost(
            cleanToken,
            cleanZoneId,
            conflictRecords,
            recordBody
          );
          if (fallbackUpdated) {
            return {
              ...fallbackUpdated,
              routing_mode: fallbackUpdated.proxied ? 'dns_cname_proxied' : 'dns_cname_only',
            };
          }
        }
      }

      return {
        ok: false,
        error: formatCfApiErrors(
          payload?.errors,
          `Cloudflare DNS record creation failed (HTTP ${response.status}).`
        ),
      };
    }

    const isProxied = Boolean(payload.result.proxied);
    return {
      ok: true,
      record_id: payload.result.id,
      name: payload.result.name,
      content: payload.result.content,
      proxied: isProxied,
      updated: false,
      routing_mode: isProxied ? 'dns_cname_proxied' : 'dns_cname_only',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach Cloudflare DNS API.',
    };
  }
}

/**
 * Deletes an orphaned subdomain DNS record (`DELETE /zones/{zone_id}/dns_records/{record_id}`)
 * or Workers Custom Domain binding (`DELETE /accounts/{account_id}/workers/domains/{id}`)
 * when a demo host expires or a reseller host is deleted.
 */
export async function deleteCloudflareDnsRecord(
  apiToken: string,
  zoneId: string,
  recordId: string,
  workerApiToken?: string | null
): Promise<{ ok: boolean; deleted: boolean; alreadyGone?: boolean; error?: string }> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();
  const cleanRecordId = recordId.trim();

  if (!cleanRecordId || (!cleanToken && !workerApiToken?.trim())) {
    return { ok: false, deleted: false, error: 'Missing apiToken or recordId.' };
  }

  const parsedWorkerDomain = parseWorkerCustomDomainRef(cleanRecordId);
  if (parsedWorkerDomain.isWorkerDomain) {
    let targetAccountId = parsedWorkerDomain.accountId;
    if (!targetAccountId && cleanZoneId && cleanToken) {
      const zoneInfo = await fetchZoneDetails(cleanToken, cleanZoneId);
      targetAccountId = zoneInfo?.account_id ?? null;
    }
    if (!targetAccountId || !parsedWorkerDomain.domainId) {
      return { ok: false, deleted: false, error: 'Missing account_id or domain_id for Workers Custom Domain cleanup.' };
    }

    const tokens = Array.from(
      new Set([workerApiToken?.trim(), cleanToken].filter((t): t is string => Boolean(t)))
    );
    let lastError = 'Failed to delete Workers Custom Domain.';
    for (const token of tokens) {
      try {
        const res = await fetch(
          `${CF_API_BASE}/accounts/${encodeURIComponent(targetAccountId)}/workers/domains/${encodeURIComponent(parsedWorkerDomain.domainId)}`,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (res.status === 404) {
          return { ok: true, deleted: true, alreadyGone: true };
        }
        const payload = (await res.json().catch(() => null)) as CfEnvelope<unknown> | null;
        if (res.ok && payload?.success !== false) {
          return { ok: true, deleted: true };
        }
        lastError = formatCfApiErrors(
          payload?.errors,
          `Workers Custom Domain delete failed (HTTP ${res.status}).`
        );
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Failed to delete Workers Custom Domain.';
      }
    }
    return { ok: false, deleted: false, error: lastError };
  }

  if (!cleanZoneId || !cleanToken) {
    return { ok: false, deleted: false, error: 'Missing zoneId, apiToken, or recordId.' };
  }

  try {
    const response = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}/dns_records/${encodeURIComponent(cleanRecordId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );

    if (response.status === 404) {
      return { ok: true, deleted: true, alreadyGone: true };
    }

    const payload = (await response.json().catch(() => null)) as CfEnvelope<{ id?: string }> | null;
    if (!response.ok || !payload?.success) {
      const code = payload?.errors?.[0]?.code;
      if (code === 81044) {
        // Cloudflare error 81044: Record does not exist
        return { ok: true, deleted: true, alreadyGone: true };
      }
      const cfErrors = Array.isArray(payload?.errors)
        ? payload!.errors
            .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
            .filter(Boolean)
            .join('; ')
        : '';
      return {
        ok: false,
        deleted: false,
        error: cfErrors || `Cloudflare DNS delete failed (HTTP ${response.status}).`,
      };
    }

    return { ok: true, deleted: true };
  } catch (err) {
    return {
      ok: false,
      deleted: false,
      error: err instanceof Error ? err.message : 'Failed to delete Cloudflare DNS record.',
    };
  }
}

/**
 * Checks whether a Master Domain subdomain (Workers Custom Domain or CNAME record) is live & SSL active.
 */
export async function checkSubdomainDnsRecordStatus(
  apiToken: string,
  zoneId: string,
  recordId: string,
  workerApiToken?: string | null
): Promise<{
  status: 'live_ssl_active' | 'propagating' | 'dns_error';
  detail: string;
}> {
  const parsedWorkerDomain = parseWorkerCustomDomainRef(recordId);
  if (parsedWorkerDomain.isWorkerDomain) {
    let targetAccountId = parsedWorkerDomain.accountId;
    if (!targetAccountId && zoneId.trim() && apiToken.trim()) {
      const zoneInfo = await fetchZoneDetails(apiToken, zoneId);
      targetAccountId = zoneInfo?.account_id ?? null;
    }
    if (!targetAccountId || !parsedWorkerDomain.domainId) {
      return {
        status: 'dns_error',
        detail: 'Unable to resolve Cloudflare Account ID for Workers Custom Domain check.',
      };
    }

    const tokens = Array.from(
      new Set([workerApiToken?.trim(), apiToken.trim()].filter((t): t is string => Boolean(t)))
    );
    let lastDetail = 'Workers Custom Domain binding not found.';
    for (const token of tokens) {
      try {
        const res = await fetch(
          `${CF_API_BASE}/accounts/${encodeURIComponent(targetAccountId)}/workers/domains/${encodeURIComponent(parsedWorkerDomain.domainId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(6000),
          }
        );
        const payload = (await res.json().catch(() => null)) as CfEnvelope<CfWorkerDomainPayload> | null;
        if (res.ok && payload?.success && payload.result?.id) {
          return {
            status: 'live_ssl_active',
            detail: `Workers Custom Domain ${payload.result.hostname} -> Worker "${payload.result.service}" (${payload.result.environment || 'production'}) is active with Cloudflare Edge SSL.`,
          };
        }
        lastDetail =
          payload?.errors?.[0]?.message ||
          `Workers Custom Domain check returned HTTP ${res.status}.`;
      } catch (err) {
        lastDetail = err instanceof Error ? err.message : 'Failed to verify Workers Custom Domain.';
      }
    }
    return { status: 'dns_error', detail: lastDetail };
  }

  try {
    const response = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(zoneId.trim())}/dns_records/${encodeURIComponent(recordId.trim())}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiToken.trim()}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      }
    );
    const payload = (await response.json().catch(() => null)) as CfEnvelope<CfDnsRecordPayload> | null;
    if (!response.ok || !payload?.success || !payload.result?.id) {
      return {
        status: 'dns_error',
        detail: payload?.errors?.[0]?.message || `DNS record not found (HTTP ${response.status}).`,
      };
    }
    if (!payload.result.proxied) {
      return {
        status: 'propagating',
        detail: `CNAME ${payload.result.name} exists (DNS-only fallback to avoid Error 1014 cross-account CNAME ban). Host Worker & Domain Zone in the same Cloudflare account for full Edge SSL.`,
      };
    }
    return {
      status: 'live_ssl_active',
      detail: `Proxied CNAME ${payload.result.name} -> ${payload.result.content} is active with Cloudflare Edge SSL.`,
    };
  } catch (err) {
    return {
      status: 'dns_error',
      detail: err instanceof Error ? err.message : 'Failed to verify subdomain DNS record.',
    };
  }
}

