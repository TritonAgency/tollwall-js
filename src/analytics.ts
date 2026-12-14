// Bring-your-own analytics (TollWall SPEC §8.3): the event hook's types and the optional
// Microsoft Clarity and Umami adapters. Adapters only call tools already on the page; they load
// nothing and make no requests of their own.

/** The analytics events the SDK reports to `onEvent` listeners (the same names as server-side). */
export type AnalyticsEventName =
  | 'placement_registered' | 'paywall_open' | 'paywall_close' | 'paywall_decline' | 'holdout'
  | 'purchase_start' | 'purchase_cancel' | 'purchase_fail' | 'purchase_complete' | 'restore' | 'entitlements_changed';

/** Flat properties; keys are absent when unknown. No user id or personal data. */
export interface AnalyticsProperties {
  placement?: string; paywall_id?: string; variant_id?: string; rule_id?: string; product_identifier?: string;
  environment?: 'test' | 'live';
  /** Comma-separated active entitlement ids (entitlements_changed, purchase_complete, restore). */
  entitlements?: string;
}

export interface AnalyticsEvent { name: AnalyticsEventName; properties: AnalyticsProperties }
export type AnalyticsListener = (event: AnalyticsEvent) => void;

/** The name an adapter sends to the tool: `tollwall_paywall_open`. */
export const toolEventName = (name: string) => `tollwall_${name}`;

type Fn = (...args: unknown[]) => unknown;
const pageFn = (name: string): Fn | null => {
  const w = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
  return w && typeof w[name] === 'function' ? (w[name] as Fn) : null;
};

/**
 * Microsoft Clarity: each property as a custom tag `tollwall_<key>`, then a custom event
 * `tollwall_<name>`. Does nothing when Clarity is not on the page.
 */
export function clarity(): AnalyticsListener {
  return (e) => {
    const c = pageFn('clarity');
    if (!c) return;
    for (const [k, v] of Object.entries(e.properties)) if (v !== undefined && v !== '') c('set', toolEventName(k), String(v).slice(0, 255));
    c('event', toolEventName(e.name));
  };
}

/** Umami: `umami.track('tollwall_<name>', properties)`. Does nothing when the Umami script is not on the page. */
export function umami(): AnalyticsListener {
  return (e) => {
    const u = typeof window !== 'undefined' ? (window as unknown as { umami?: { track?: Fn } }).umami : undefined;
    if (u && typeof u.track === 'function') u.track(toolEventName(e.name), { ...e.properties });
  };
}
