// @tollwall/js/server: server-side helpers. Verifies TollWall outbound webhooks (API SPEC §8) with
// WebCrypto, so it runs unchanged on Node 20+, Cloudflare Workers, Deno and Bun. No DOM, no
// dependencies. Never ship this to a browser: it needs the endpoint's signing secret.

/** The JSON body TollWall posts to a webhook endpoint. */
export interface WebhookPurchase {
  id: string; product_identifier: string | null; store: string; status: string; period_type: string;
  purchased_at: string | null; expires_at: string | null; will_renew: boolean;
}
export type WebhookEventType = 'initial_purchase' | 'renewal' | 'cancellation' | 'uncancellation' | 'expiration' | 'billing_issue' | 'refund'
  | 'product_change' | 'non_renewing_purchase' | 'entitlement_granted' | 'entitlement_revoked' | 'transfer' | 'test';
export interface WebhookEvent {
  api_version: string;
  /** `evt_…`, the same value as the `Tollwall-Event-Id` header. Deduplicate on it: delivery is at-least-once. */
  id: string;
  type: WebhookEventType | (string & {});
  environment: 'test' | 'live';
  created_at: string;
  project_id: string;
  app_user_id: string | null;
  aliases: string[];
  product_identifier: string | null;
  entitlements: string[];
  store: string | null;
  purchase: WebhookPurchase | null;
}

export type WebhookErrorCode = 'missing_secret' | 'missing_header' | 'malformed_header' | 'timestamp_out_of_tolerance' | 'signature_mismatch' | 'invalid_body';

/** Thrown by `verifyWebhook`. Answer the request with 400 and do not process it. */
export class WebhookVerificationError extends Error {
  readonly code: WebhookErrorCode;
  constructor(code: WebhookErrorCode, message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
    this.code = code;
  }
}

export interface VerifyWebhookOptions {
  /** Maximum age (and clock skew) of the signature timestamp in seconds. Default 300. */
  toleranceSec?: number;
  /** "Now" in milliseconds since the epoch. Default `Date.now()`. For tests. */
  now?: number;
}

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** Compares two strings without leaking where they differ. */
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}

function bodyBytes(rawBody: string | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (typeof rawBody === 'string') return enc.encode(rawBody);
  if (rawBody instanceof ArrayBuffer) return new Uint8Array(rawBody);
  if (ArrayBuffer.isView(rawBody)) return new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  throw new WebhookVerificationError('invalid_body', 'Pass the raw request body as a string, ArrayBuffer or Uint8Array, not parsed JSON');
}

/**
 * Verifies a TollWall webhook and returns the parsed event.
 *
 * `rawBody` must be the request body exactly as received (before any JSON parsing), `header` the
 * value of the `Tollwall-Signature` header (`t=<unix>,v1=<hex>`), `secret` the endpoint's signing
 * secret (`whsec_tw_…`). Throws `WebhookVerificationError` when anything is off.
 */
export async function verifyWebhook<T = WebhookEvent>(rawBody: string | ArrayBuffer | ArrayBufferView, header: string | null | undefined, secret: string,
  options: VerifyWebhookOptions = {}): Promise<T> {
  if (typeof secret !== 'string' || !secret) throw new WebhookVerificationError('missing_secret', 'The endpoint signing secret is missing');
  if (typeof header !== 'string' || !header.trim()) throw new WebhookVerificationError('missing_header', 'The Tollwall-Signature header is missing');
  let t = NaN;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't' && /^\d{1,12}$/.test(v)) t = Number(v);
    else if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) signatures.push(v.toLowerCase());
  }
  if (!Number.isFinite(t) || !signatures.length) throw new WebhookVerificationError('malformed_header', 'The Tollwall-Signature header must look like t=<unix seconds>,v1=<hex>');
  const tolerance = options.toleranceSec ?? 300;
  const now = (options.now ?? Date.now()) / 1000;
  if (Math.abs(now - t) > tolerance) throw new WebhookVerificationError('timestamp_out_of_tolerance', `The signature timestamp is more than ${tolerance} seconds away from now`);

  const bytes = bodyBytes(rawBody);
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) throw new Error('verifyWebhook needs WebCrypto (globalThis.crypto.subtle): Node 20+, Workers, Deno or Bun');
  const key = await subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const prefix = enc.encode(`${t}.`);
  const signed = new Uint8Array(prefix.length + bytes.length);
  signed.set(prefix); signed.set(bytes, prefix.length);
  const expected = hex(await subtle.sign('HMAC', key, signed));
  let match = false;
  for (const s of signatures) match = safeEqual(s, expected) || match;
  if (!match) throw new WebhookVerificationError('signature_mismatch', 'The signature does not match: check the secret and that you pass the raw body');

  try { return JSON.parse(new TextDecoder().decode(bytes)) as T; }
  catch { throw new WebhookVerificationError('invalid_body', 'The body is not valid JSON'); }
}
