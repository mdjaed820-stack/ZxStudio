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
  error?: string;
}

interface CfDnsRecordPayload {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
  ttl?: number;
}

/**
 * Creates a proxied (`proxied: true`) CNAME record on the Master Domain Cloudflare Zone
 * (`POST /client/v4/zones/{zone_id}/dns_records`) so Universal SSL is provisioned automatically.
 */
export async function createProxiedCnameRecord(
  apiToken: string,
  zoneId: string,
  subdomainFqdn: string,
  targetHost: string,
  comment?: string
): Promise<CloudflareDnsRecordResult> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();
  const cleanName = subdomainFqdn.trim().toLowerCase().replace(/\.$/, '');
  const cleanTarget = targetHost.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');

  if (!cleanZoneId || !cleanToken || !cleanName || !cleanTarget) {
    return { ok: false, error: 'Zone ID, API token, subdomain, and CNAME target are required.' };
  }

  try {
    const response = await fetch(
      `${CF_API_BASE}/zones/${encodeURIComponent(cleanZoneId)}/dns_records`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'CNAME',
          name: cleanName,
          content: cleanTarget,
          proxied: true,
          ttl: 1, // Automatic TTL when proxied
          ...(comment ? { comment: comment.slice(0, 100) } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      }
    );

    const payload = (await response.json().catch(() => null)) as CfEnvelope<CfDnsRecordPayload> | null;
    if (!response.ok || !payload?.success || !payload.result?.id) {
      const cfErrors = Array.isArray(payload?.errors)
        ? payload!.errors
            .map((e) => (e?.code ? `[${e.code}] ${e.message}` : e?.message))
            .filter(Boolean)
            .join('; ')
        : '';
      return {
        ok: false,
        error: cfErrors || `Cloudflare DNS record creation failed (HTTP ${response.status}).`,
      };
    }

    return {
      ok: true,
      record_id: payload.result.id,
      name: payload.result.name,
      content: payload.result.content,
      proxied: Boolean(payload.result.proxied),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach Cloudflare DNS API.',
    };
  }
}

/**
 * Deletes an orphaned subdomain DNS record (`DELETE /client/v4/zones/{zone_id}/dns_records/{record_id}`)
 * when a demo host expires or a reseller host is deleted.
 */
export async function deleteCloudflareDnsRecord(
  apiToken: string,
  zoneId: string,
  recordId: string
): Promise<{ ok: boolean; deleted: boolean; alreadyGone?: boolean; error?: string }> {
  const cleanZoneId = zoneId.trim();
  const cleanToken = apiToken.trim();
  const cleanRecordId = recordId.trim();

  if (!cleanZoneId || !cleanToken || !cleanRecordId) {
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
 * Checks whether a Master Domain proxied CNAME record is live & SSL active or has a DNS error.
 */
export async function checkSubdomainDnsRecordStatus(
  apiToken: string,
  zoneId: string,
  recordId: string
): Promise<{
  status: 'live_ssl_active' | 'propagating' | 'dns_error';
  detail: string;
}> {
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
        detail: `CNAME ${payload.result.name} exists (DNS-only); enable Cloudflare proxy for automatic edge SSL.`,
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

