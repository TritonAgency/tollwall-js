// The hosted paywall -> host bridge. One JSON message per action:
//   { v: 1, type: "ready"|"purchase"|"restore"|"close"|"open_url", product_identifier?, url? }
// `ready` also carries `close_button` and `gated` (booleans).
// A message counts only when it comes from the paywall origin AND from our iframe's window.

export type BridgeMessage =
  | { type: 'ready'; closable: boolean | null; gated: boolean | null }
  | { type: 'purchase'; product_identifier: string }
  | { type: 'restore' }
  | { type: 'close' }
  | { type: 'open_url'; url: string };

const IDENTIFIER = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

/** Parses the payload of a bridge message. Returns null for anything that is not one. */
export function parseBridgeMessage(data: unknown): BridgeMessage | null {
  let d = data;
  if (typeof d === 'string') {
    if (d.length > 4096) return null;
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const m = d as Record<string, unknown>;
  if (m.v !== 1) return null;
  switch (m.type) {
    case 'ready': return {
      type: 'ready',
      closable: typeof m.close_button === 'boolean' ? m.close_button : null,
      gated: typeof m.gated === 'boolean' ? m.gated : null,
    };
    case 'restore': return { type: 'restore' };
    case 'close': return { type: 'close' };
    case 'purchase':
      return typeof m.product_identifier === 'string' && IDENTIFIER.test(m.product_identifier)
        ? { type: 'purchase', product_identifier: m.product_identifier } : null;
    case 'open_url':
      return typeof m.url === 'string' && isHttpsUrl(m.url) ? { type: 'open_url', url: m.url } : null;
    default: return null;
  }
}

export function isHttpsUrl(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

/** Origin and source check for a `message` event. Both must match. */
export function isTrustedMessage(
  event: { origin: string; source: unknown },
  expectedOrigin: string,
  frameWindow: unknown,
): boolean {
  return !!frameWindow && event.source === frameWindow && event.origin === expectedOrigin;
}
