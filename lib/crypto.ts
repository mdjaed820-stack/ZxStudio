/**
 * Web Crypto API utilities (Cloudflare Workers + modern browser compatible).
 *
 * - AES-GCM 256-bit authenticated encryption for pooled Cloudflare API tokens (`api_token_enc`).
 * - SHA-256 hex digest for 1-time GitHub Actions `job_token` storage.
 * - Cryptographically secure random token generation and timing-safe comparison.
 */

const ENCRYPTION_VERSION_PREFIX = 'v1';
const IV_BYTE_LENGTH = 12; // Recommended 96-bit nonce for AES-GCM

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function importAesKey(masterKeyBase64: string): Promise<CryptoKey> {
  const trimmed = masterKeyBase64.trim();
  if (!trimmed) {
    throw new Error('MASTER_ENCRYPTION_KEY is missing.');
  }

  let keyBytes: Uint8Array;
  // Support either 32-byte base64 key or derive a 256-bit key via SHA-256 from a long secret passphrase.
  try {
    const decoded = base64ToBytes(trimmed);
    if (decoded.byteLength === 32) {
      keyBytes = decoded;
    } else {
      const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(trimmed));
      keyBytes = new Uint8Array(hashBuffer);
    }
  } catch {
    const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(trimmed));
    keyBytes = new Uint8Array(hashBuffer);
  }

  return crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a Cloudflare API token using AES-256-GCM.
 * Stored format: `v1:<iv_base64>:<ciphertext_and_tag_base64>`
 */
export async function encryptToken(plaintextToken: string, masterKeyBase64: string): Promise<string> {
  const clean = plaintextToken.trim();
  if (!clean) {
    throw new Error('Cannot encrypt an empty token.');
  }

  const key = await importAesKey(masterKeyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const encoded = new TextEncoder().encode(clean);

  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return `${ENCRYPTION_VERSION_PREFIX}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuffer))}`;
}

/**
 * Decrypts a stored `api_token_enc` value back into the raw Cloudflare API token.
 * Must only be called strictly in memory right before an outbound Cloudflare API call
 * or inside `/api/internal/deploy-context` after consuming a valid 1-time `job_token`.
 */
export async function decryptToken(encryptedPayload: string, masterKeyBase64: string): Promise<string> {
  const parts = encryptedPayload.split(':');
  if (parts.length !== 3 || parts[0] !== ENCRYPTION_VERSION_PREFIX) {
    throw new Error('Unsupported encrypted token format.');
  }

  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  if (iv.byteLength !== IV_BYTE_LENGTH || ciphertext.byteLength === 0) {
    throw new Error('Invalid AES-GCM ciphertext payload.');
  }

  const key = await importAesKey(masterKeyBase64);
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
    },
    key,
    ciphertext.buffer.slice(ciphertext.byteOffset, ciphertext.byteOffset + ciphertext.byteLength) as ArrayBuffer
  );

  return new TextDecoder().decode(plainBuffer);
}

/**
 * Returns SHA-256 hex digest of a secret or 1-time job token.
 */
export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Generates a high-entropy one-time job token for GitHub Actions `workflow_dispatch`.
 * Only the SHA-256 hash is persisted in D1; the raw token is passed once and never logged.
 */
export function generateJobToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToHex(bytes);
}

/**
 * Constant-time string comparison to reduce timing side-channels when verifying tokens/hashes.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);

  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Safe operator display hint (never reveals secret material).
 */
export function getTokenHint(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
}
