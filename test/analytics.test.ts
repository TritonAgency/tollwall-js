// Bring-your-own analytics (SPEC §8.3): onEvent, and the Clarity and Umami adapters.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clarity, umami, type AnalyticsEvent } from '../src/analytics';
import { TollwallClient } from '../src/core';
import { PAY, PK, mockApi, settle } from './helpers';

let client: TollwallClient;
const frameWindow = { postMessage: vi.fn() };
const shadow = () => (document.querySelector('[data-tollwall-ui]') as HTMLElement).shadowRoot!;
const frame = () => shadow().querySelector('iframe') as HTMLIFrameElement;
function fromPaywall(data: unknown) {
  const e = new MessageEvent('message', { data, origin: PAY });
  Object.defineProperty(e, 'source', { value: frameWindow });
  window.dispatchEvent(e);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '<main></main>';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  client = new TollwallClient();
});
afterEach(() => {
  client.destroy();
  document.querySelectorAll('[data-tollwall-ui]').forEach((el) => el.remove());
  vi.unstubAllGlobals();
  delete (window as any).clarity;
  delete (window as any).umami;
});

async function purchaseFlow(seen: AnalyticsEvent[]) {
  const api = mockApi();
  client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
  client.onEvent((e) => seen.push(e));
  await client.getCustomerInfo();
  const result = client.register('export', {}, () => {});
  await settle();
  Object.defineProperty(frame(), 'contentWindow', { value: frameWindow, configurable: true });
  fromPaywall({ v: 1, type: 'ready' });
  fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
  await settle();
  (shadow().querySelector('[role="dialog"] button.go') as HTMLButtonElement).click();
  await result;
  return api;
}

describe('onEvent', () => {
  it('reports the purchase flow with flat properties and the server-side names', async () => {
    const seen: AnalyticsEvent[] = [];
    await purchaseFlow(seen);
    expect(seen.map((e) => e.name)).toEqual(['placement_registered', 'paywall_open', 'purchase_start', 'entitlements_changed', 'purchase_complete', 'paywall_close']);
    const attribution = { placement: 'export', paywall_id: 'pw_gated', variant_id: 'var_a', rule_id: 'rule_export', environment: 'test' };
    expect(seen[1].properties).toEqual(attribution);
    expect(seen[2].properties).toEqual({ ...attribution, product_identifier: 'plus_monthly' });
    expect(seen[3].properties).toEqual({ environment: 'test', entitlements: 'pro' });
    expect(seen[4].properties).toEqual({ ...attribution, product_identifier: 'plus_monthly', entitlements: 'pro' });
    for (const e of seen) expect(JSON.stringify(e)).not.toContain('u_1'); // no user id
  });

  it('a throwing listener is ignored; unsubscribe stops delivery', async () => {
    mockApi();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const seen: string[] = [];
    client.onEvent(() => { throw new Error('boom'); });
    const off = client.onEvent((e) => seen.push(e.name));
    await client.register('holdout');
    expect(seen).toEqual(['placement_registered', 'holdout']);
    off();
    await client.register('holdout');
    expect(seen).toHaveLength(2);
  });

  it('restore is reported after it finished, with the restored entitlements; no change on the first load', async () => {
    const state = { entitled: false };
    mockApi(undefined, state);
    client.configure({ apiKey: PK, appUserId: 'u_2', declarative: false });
    const seen: AnalyticsEvent[] = [];
    client.onEvent((e) => seen.push(e));
    await client.getCustomerInfo();
    expect(seen).toEqual([]);
    state.entitled = true;
    await client.restore();
    expect(seen.map((e) => [e.name, e.properties.entitlements])).toEqual([['entitlements_changed', 'pro'], ['restore', 'pro']]);
  });
});

describe('adapters', () => {
  it('Clarity: tags then the event, prefixed; nothing when Clarity is absent', () => {
    const ev: AnalyticsEvent = { name: 'paywall_open', properties: { placement: 'export', paywall_id: 'pw_1', environment: 'live' } };
    expect(() => clarity()(ev)).not.toThrow();
    const calls: unknown[][] = [];
    (window as any).clarity = (...a: unknown[]) => calls.push(a);
    clarity()(ev);
    expect(calls).toEqual([['set', 'tollwall_placement', 'export'], ['set', 'tollwall_paywall_id', 'pw_1'], ['set', 'tollwall_environment', 'live'], ['event', 'tollwall_paywall_open']]);
  });

  it('Umami: umami.track with the properties; nothing when Umami is absent', () => {
    const ev: AnalyticsEvent = { name: 'purchase_complete', properties: { product_identifier: 'pro_monthly', entitlements: 'pro' } };
    expect(() => umami()(ev)).not.toThrow();
    const track = vi.fn();
    (window as any).umami = { track };
    umami()(ev);
    expect(track).toHaveBeenCalledWith('tollwall_purchase_complete', { product_identifier: 'pro_monthly', entitlements: 'pro' });
  });
});
