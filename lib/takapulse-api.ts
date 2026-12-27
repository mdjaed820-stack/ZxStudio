/**
 * Central TakaPulse Payment Gateway API client & webhook verifier.
 *
 * Security invariants:
 *   - API key (`PAYMENT_GATEWAY_API_KEY`) stays strictly in server-side Worker Secrets.
 *   - Outbound gateway URL is strictly validated (HTTPS only, blocks loopback/private/metadata IPs).
 *   - Outbound request enforces an 8-second timeout via `AbortSignal.timeout(8000)`.
 *   - Webhook verification uses constant-time HMAC-SHA256 / API-key digest comparison.
 */

import { sha256Hex, timingSafeEqual } from './crypto';
import { safeHttpsUrl } from './types';

export interface CreateTakaPulseCheckoutInput {
  gatewayUrl: string;
  apiKey: string;
  orderId: string;
  amountBdt: number;
  domain: string;
  packageName: string;
  customerName: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
  webhookUrl: string;
}

export interface TakaPulseCheckoutResult {
  ok: boolean;
  invoice_id?: string;
  checkout_url?: string;
  error?: string;
}

export interface TakaPulseWebhookPayload {
  event?: string;
  status?: string;
  invoice_id?: string;
  order_id?: string;
  metadata?: {
    deployment_id?: string;
    domain?: string;
  };
  amount?: number;
  payment_method?: string;
  sender_number?: string;
  trx_id?: string;
  transaction_id?: string;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateGatewayOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (isBlockedPrivateHost(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Calls `POST ${PAYMENT_GATEWAY_URL}/api/v1/payment/create` with `X-API-Key`
 * and returns a validated hosted TakaPulse checkout URL.
 */
export async function createTakaPulseCheckout(
  input: CreateTakaPulseCheckoutInput
): Promise<TakaPulseCheckoutResult> {
  const origin = validateGatewayOrigin(input.gatewayUrl);
  if (!origin) {
    return { ok: false, error: 'PAYMENT_GATEWAY_URL must be a valid public HTTPS origin.' };
  }
  if (!input.apiKey.trim()) {
    return { ok: false, error: 'PAYMENT_GATEWAY_API_KEY is not configured.' };
  }

  try {
    const response = await fetch(`${origin}/api/v1/payment/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-API-Key': input.apiKey.trim(),
        'Brand-Key': input.apiKey.trim(),
      },
      body: JSON.stringify({
        order_id: input.orderId,
        amount: input.amountBdt,
        currency: 'BDT',
        description: `${input.packageName} — ${input.domain}`,
        customer_name: input.customerName,
        customer_email: input.customerEmail,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        webhook_url: input.webhookUrl,
        metadata: {
          deployment_id: input.orderId,
          domain: input.domain,
        },
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data = (await response.json().catch(() => ({}))) as {
      invoice_id?: string;
      payment_id?: string;
      checkout_url?: string;
      payment_url?: string;
      url?: string;
      message?: string;
      error?: string;
      data?: {
        invoice_id?: string;
        checkout_url?: string;
        payment_url?: string;
      };
    };

    if (!response.ok) {
      return {
        ok: false,
        error: data.error || data.message || `TakaPulse API returned HTTP ${response.status}.`,
      };
    }

    const rawCheckout =
      data.checkout_url ??
      data.payment_url ??
      data.url ??
      data.data?.checkout_url ??
      data.data?.payment_url ??
      '';
    const verifiedCheckout = safeHttpsUrl(rawCheckout);
    if (!verifiedCheckout) {
      return { ok: false, error: 'TakaPulse returned an invalid checkout URL.' };
    }

    const invoiceId =
      data.invoice_id ?? data.payment_id ?? data.data?.invoice_id ?? `tp_${input.orderId}`;

    return {
      ok: true,
      invoice_id: invoiceId,
      checkout_url: verifiedCheckout,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach TakaPulse payment gateway.',
    };
  }
}

/**
 * Verifies an incoming TakaPulse webhook request using either:
 *   1. HMAC-SHA256 `X-TakaPulse-Signature` / `X-Webhook-Signature` header (against `webhookSecret` or `brandKey`), or
 *   2. Constant-time SHA-256 comparison of `Brand-Key` / `X-Brand-Key` / `X-API-Key` against `brandKey` / `apiKey`.
 */
export async function verifyTakaPulseWebhook(
  rawBody: string,
  headers: {
    signatureHeader?: string | null;
    apiKeyHeader?: string | null;
    brandKeyHeader?: string | null;
  },
  secrets: {
    webhookSecret?: string | null;
    apiKey?: string | null;
    brandKey?: string | null;
  }
): Promise<boolean> {
  const expectedKey = (secrets.brandKey ?? secrets.apiKey ?? '').trim();
  const hmacSecret = (secrets.webhookSecret ?? '').trim() || expectedKey;
  const signature = headers.signatureHeader?.trim().replace(/^sha256=/i, '') ?? '';

  if (signature) {
    if (!hmacSecret) return false;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(hmacSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
    const expectedHex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
    return timingSafeEqual(signature.toLowerCase(), expectedHex);
  }

  const providedKey = (headers.brandKeyHeader ?? headers.apiKeyHeader ?? '').trim();
  if (!expectedKey || !providedKey) return false;

  const [a, b] = await Promise.all([sha256Hex(providedKey), sha256Hex(expectedKey)]);
  return timingSafeEqual(a, b);
}
