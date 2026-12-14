/*! TollWall server helpers v0.4.0 | MIT License | https://tollwall.com/docs/webhooks */

// src/server.ts
var WebhookVerificationError = class extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WebhookVerificationError";
    this.code = code;
  }
};
var enc = new TextEncoder();
var hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
function safeEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}
function bodyBytes(rawBody) {
  if (typeof rawBody === "string") return enc.encode(rawBody);
  if (rawBody instanceof ArrayBuffer) return new Uint8Array(rawBody);
  if (ArrayBuffer.isView(rawBody)) return new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  throw new WebhookVerificationError("invalid_body", "Pass the raw request body as a string, ArrayBuffer or Uint8Array, not parsed JSON");
}
async function verifyWebhook(rawBody, header, secret, options = {}) {
  if (typeof secret !== "string" || !secret) throw new WebhookVerificationError("missing_secret", "The endpoint signing secret is missing");
  if (typeof header !== "string" || !header.trim()) throw new WebhookVerificationError("missing_header", "The Tollwall-Signature header is missing");
  let t = NaN;
  const signatures = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) t = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) signatures.push(v.toLowerCase());
  }
  if (!Number.isFinite(t) || !signatures.length) throw new WebhookVerificationError("malformed_header", "The Tollwall-Signature header must look like t=<unix seconds>,v1=<hex>");
  const tolerance = options.toleranceSec ?? 300;
  const now = (options.now ?? Date.now()) / 1e3;
  if (Math.abs(now - t) > tolerance) throw new WebhookVerificationError("timestamp_out_of_tolerance", `The signature timestamp is more than ${tolerance} seconds away from now`);
  const bytes = bodyBytes(rawBody);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("verifyWebhook needs WebCrypto (globalThis.crypto.subtle): Node 20+, Workers, Deno or Bun");
  const key = await subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const prefix = enc.encode(`${t}.`);
  const signed = new Uint8Array(prefix.length + bytes.length);
  signed.set(prefix);
  signed.set(bytes, prefix.length);
  const expected = hex(await subtle.sign("HMAC", key, signed));
  let match = false;
  for (const s of signatures) match = safeEqual(s, expected) || match;
  if (!match) throw new WebhookVerificationError("signature_mismatch", "The signature does not match: check the secret and that you pass the raw body");
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new WebhookVerificationError("invalid_body", "The body is not valid JSON");
  }
}
export {
  WebhookVerificationError,
  verifyWebhook
};
//# sourceMappingURL=server.esm.js.map
