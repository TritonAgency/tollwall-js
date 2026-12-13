// The overlay and the purchase flows, with the hosted paywall page played by the test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TollwallClient } from '../src/core';
import { TollwallError } from '../src/types';
import { PAY, PK, info, mockApi, settle } from './helpers';

let client: TollwallClient;
const frameWindow = { postMessage: vi.fn() };

const host = () => document.querySelector('[data-tollwall-ui]') as HTMLElement | null;
const shadow = () => host()!.shadowRoot!;
const frame = () => shadow().querySelector('iframe') as HTMLIFrameElement;
const dialog = () => shadow().querySelector('[role="dialog"]') as HTMLElement | null;
/** A message from the paywall page, as the browser would deliver it. */
function fromPaywall(data: unknown, origin = PAY, source: unknown = frameWindow) {
  const e = new MessageEvent('message', { data, origin });
  Object.defineProperty(e, 'source', { value: source });
  window.dispatchEvent(e);
}
async function open(placement = 'export', feature = vi.fn()) {
  const result = client.register(placement, {}, feature);
  await settle();
  expect(host()).not.toBeNull();
  // happy-dom does not load frames here; stand in for the frame's window.
  Object.defineProperty(frame(), 'contentWindow', { value: frameWindow, configurable: true });
  return { result, feature };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '<main id="page"><button id="trigger">Open</button></main>';
  document.documentElement.style.overflow = '';
  frameWindow.postMessage.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  client = new TollwallClient();
});
afterEach(() => {
  client.destroy();
  document.querySelectorAll('[data-tollwall-ui]').forEach((el) => el.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('paywall overlay', () => {
  it('opens the hosted paywall in a locked-down iframe and locks the page', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u 1', declarative: false });
    const opened = vi.fn();
    client.on('paywallOpen', opened);
    await open();
    const f = frame();
    const url = new URL(f.src);
    expect(url.origin + url.pathname).toBe(PAY + '/p/pw_gated');
    expect(Object.fromEntries(url.searchParams)).toEqual({ pk: PK, user: 'u 1', embed: 'iframe', placement: 'export' });
    expect(f.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(f.getAttribute('allow')).toBe('');
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(f.title).toBe('Paywall');
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect((document.getElementById('page') as HTMLElement).inert).toBe(true);
    expect(opened).toHaveBeenCalledWith({ placement: 'export', paywallId: 'pw_gated', variantId: 'var_a' });
    expect(shadow().querySelector('[role="status"]')!.textContent).toContain('Loading');
  });

  it('ignores messages from another origin or another window', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const { feature } = await open();
    fromPaywall({ v: 1, type: 'ready' }, 'https://evil.example');
    fromPaywall({ v: 1, type: 'ready' }, PAY, window);
    expect(frame().classList.contains('on')).toBe(false);
    fromPaywall({ v: 1, type: 'ready' });
    expect(frame().classList.contains('on')).toBe(true);
    fromPaywall({ v: 1, type: 'close' }, 'https://evil.example');
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' }, PAY, {});
    fromPaywall({ v: 2, type: 'close' });
    await settle();
    expect(host()).not.toBeNull();
    expect(api.count('/checkout')).toBe(0);
    expect(feature).not.toHaveBeenCalled();
  });

  it('ignores actions before the page said it is ready', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open();
    fromPaywall({ v: 1, type: 'close' });
    await settle();
    expect(host()).not.toBeNull();
  });

  it('declined on a gated paywall: the feature does not run, the page is restored', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const closed = vi.fn();
    client.on('paywallClose', closed);
    const { result, feature } = await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'close' });
    expect(await result).toEqual({ placement: 'export', outcome: 'declined', paywallId: 'pw_gated', variantId: 'var_a' });
    expect(feature).not.toHaveBeenCalled();
    expect(host()).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
    expect((document.getElementById('page') as HTMLElement).inert).toBe(false);
    expect(closed).toHaveBeenCalledWith({ placement: 'export', paywallId: 'pw_gated', variantId: 'var_a', outcome: 'declined' });
  });

  it('declined on a paywall that is not gated: the feature runs', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const { result, feature } = await open('soft');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'close' });
    expect((await result).outcome).toBe('declined');
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('Esc on the host closes only when the page said it may be closed', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // The page says it has no close control: Esc does nothing.
    const { result } = await open();
    fromPaywall({ v: 1, type: 'ready', close_button: false, gated: true });
    esc();
    await settle();
    expect(host()).not.toBeNull();
    fromPaywall({ v: 1, type: 'close' });
    await result;

    // The page says it can be closed.
    const second = await open();
    fromPaywall({ v: 1, type: 'ready', close_button: true, gated: true });
    esc();
    expect(await second.result).toMatchObject({ outcome: 'declined' });
    expect(second.feature).not.toHaveBeenCalled(); // gated: closing does not run the feature
  });

  it('Esc on the host falls back to close_button from the config when ready does not say', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const closable = await open('export'); // pw_gated has close_button: true
    fromPaywall({ v: 1, type: 'ready' });
    esc();
    expect((await closable.result).outcome).toBe('declined');

    const locked = await open('locked'); // close_button: false
    fromPaywall({ v: 1, type: 'ready' });
    esc();
    await settle();
    expect(host()).not.toBeNull();
    fromPaywall({ v: 1, type: 'close' });
    await locked.result;

    const unknown = await open('soft'); // config does not say: stay open
    fromPaywall({ v: 1, type: 'ready' });
    esc();
    await settle();
    expect(host()).not.toBeNull();
    fromPaywall({ v: 1, type: 'close' });
    expect((await unknown.result).outcome).toBe('declined');
    expect(unknown.feature).toHaveBeenCalledTimes(1); // not gated
  });

  it('fails open when the paywall never loads', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    const realTimeout = setTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const feature = vi.fn();
    const result = client.register('export', {}, feature);
    for (let i = 0; i < 20 && !host(); i++) await new Promise((r) => realTimeout(r, 5));
    expect(host()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(12500);
    expect((await result).outcome).toBe('error');
    expect(feature).toHaveBeenCalledTimes(1);
    expect(host()).toBeNull();
  });

  it('refuses a paywall URL on another origin (and fails open)', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false, payOrigin: 'https://pay.example' });
    const feature = vi.fn();
    const r = await client.register('export', {}, feature);
    expect(r.outcome).toBe('error');
    expect((r.error as TollwallError).code).toBe('invalid_paywall');
    expect(host()).toBeNull();
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('opens open_url links in a new tab, https only', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    await open();
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'open_url', url: 'javascript:alert(1)' });
    fromPaywall({ v: 1, type: 'open_url', url: 'https://example.com/terms' });
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('https://example.com/terms', '_blank', 'noopener,noreferrer');
  });

  it('shows one paywall at a time', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open();
    const feature = vi.fn();
    expect((await client.register('export', {}, feature)).outcome).toBe('declined');
    expect(feature).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-tollwall-ui]').length).toBe(1);
  });
});

describe('test purchase', () => {
  it('checkout -> labeled TEST dialog -> simulate -> entitled, feature runs', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const purchased = vi.fn();
    client.on('purchase', purchased);
    const { result, feature } = await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    expect(api.calls.find((c) => c.path === '/checkout')!.body).toEqual({
      app_user_id: 'u_1', product_identifier: 'plus_monthly', paywall_id: 'pw_gated', placement: 'export', variant_id: 'var_a', return_url: 'https://example.test/page',
    });
    expect(frameWindow.postMessage).toHaveBeenCalledWith({ type: 'state', purchasing: true, error: undefined }, PAY);
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(shadow().getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toBe('Test purchase');
    expect(d.textContent).toContain('Test mode');
    expect(d.textContent).toContain('No real charge');
    expect(d.textContent).toContain('Plus monthly');
    expect(d.textContent).toContain('$4.00 / month');
    expect(frame().inert).toBe(true);
    (d.querySelector('button.go') as HTMLButtonElement).click();
    expect(await result).toEqual({ placement: 'export', outcome: 'purchased', paywallId: 'pw_gated', variantId: 'var_a' });
    expect(api.calls.find((c) => c.path === '/purchases/test')!.body).toEqual({ app_user_id: 'u_1', token: 'tok_1', outcome: 'success' });
    expect(feature).toHaveBeenCalledTimes(1);
    expect(client.hasEntitlement('pro')).toBe(true);
    expect(host()).toBeNull();
    expect(purchased.mock.calls[0][0]).toMatchObject({ productIdentifier: 'plus_monthly', placement: 'export', store: 'test', restored: false });
    // Entitled now: the same placement no longer shows a paywall.
    expect((await client.register('export')).outcome).toBe('allowed');
  });

  it('cancel reports the cancel and returns to the paywall', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const { result, feature } = await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    (dialog()!.querySelectorAll('button')[1] as HTMLButtonElement).click();
    await settle();
    expect(api.calls.find((c) => c.path === '/purchases/test')!.body.outcome).toBe('cancel');
    expect(dialog()).toBeNull();
    expect(host()).not.toBeNull();
    expect(frameWindow.postMessage).toHaveBeenLastCalledWith({ type: 'state', purchasing: false, error: undefined }, PAY);
    expect(feature).not.toHaveBeenCalled();
    fromPaywall({ v: 1, type: 'close' });
    expect((await result).outcome).toBe('declined');
  });

  it('Esc cancels the dialog, not the paywall', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open('export');
    fromPaywall({ v: 1, type: 'ready', close_button: true });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    expect(dialog()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(host()).not.toBeNull();
  });

  it('ignores a product that is not in the config, and shows API errors in the paywall', async () => {
    const api = mockApi((c) => (c.path === '/checkout' ? { status: 400, json: { error: { code: 'store_unavailable', message: 'This product cannot be bought here' } } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'not_a_product' });
    await settle();
    expect(api.count('/checkout')).toBe(0);
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    expect(frameWindow.postMessage).toHaveBeenLastCalledWith({ type: 'state', purchasing: false, error: 'This product cannot be bought here' }, PAY);
    expect(host()).not.toBeNull();
  });

  it('retries checkout without return_url when the page is not an allowed return URL', async () => {
    let n = 0;
    const api = mockApi((c) => (c.path === '/checkout' && n++ === 0 ? { status: 400, json: { error: { code: 'invalid_return_url', message: 'no' } } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    const bodies = api.calls.filter((c) => c.path === '/checkout').map((c) => c.body.return_url);
    expect(bodies).toEqual(['https://example.test/page', undefined]);
    expect(dialog()).not.toBeNull();
  });
});

describe('restore from the paywall', () => {
  it('closes as purchased when an entitlement comes back', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const { result, feature } = await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    api.state.entitled = true;
    fromPaywall({ v: 1, type: 'restore' });
    expect((await result).outcome).toBe('purchased');
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('tells the page when there is nothing to restore', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'restore' });
    await settle();
    expect(frameWindow.postMessage).toHaveBeenLastCalledWith({ type: 'state', purchasing: false, error: 'No active purchases were found for this account.' }, PAY);
    expect(host()).not.toBeNull();
  });
});

describe('Stripe checkout', () => {
  it('redirects the top window and remembers what was pending', async () => {
    mockApi((c) => (c.path === '/checkout' ? { json: { store: 'stripe', url: 'https://checkout.stripe.com/c/pay/cs_test_1', checkout_id: 'chk_1' } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const navigate = vi.fn();
    (client as unknown as { navigate: (url: string) => void }).navigate = navigate;
    const { feature } = await open('export');
    fromPaywall({ v: 1, type: 'ready' });
    fromPaywall({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' });
    await settle();
    expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
    const pending = JSON.parse(sessionStorage.getItem('tollwall:' + PK.slice(6, 19) + ':pending')!);
    expect(pending).toMatchObject({ placement: 'export', params: {}, product: 'plus_monthly' });
    expect(feature).not.toHaveBeenCalled();
    expect(host()).not.toBeNull(); // stays up, busy, while the tab navigates away
  });

  it('on return with ?tollwall=success: polls until entitled, cleans the URL, fires purchase', async () => {
    const prefix = 'tollwall:' + PK.slice(6, 19) + ':';
    sessionStorage.setItem(prefix + 'pending', JSON.stringify({ placement: 'export', params: { a: 1 }, product: 'plus_monthly', at: Date.now() }));
    history.replaceState(null, '', '/page?x=1&tollwall=success#top');
    let reads = 0;
    mockApi((c) => (c.path.startsWith('/customers/') ? { json: info('u_1', ++reads >= 3) } : undefined));
    const purchased = vi.fn();
    client.on('purchase', purchased);
    vi.useFakeTimers();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(location.search).toBe('?x=1');
    expect(location.hash).toBe('#top');
    expect(shadow().querySelector('[role="status"]')!.textContent).toContain('Confirming purchase');
    expect(purchased).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4000);
    expect(purchased).toHaveBeenCalledTimes(1);
    expect(purchased.mock.calls[0][0]).toMatchObject({ productIdentifier: 'plus_monthly', placement: 'export', params: { a: 1 }, store: 'stripe' });
    expect(host()).toBeNull();
    expect(sessionStorage.getItem(prefix + 'pending')).toBeNull();
    history.replaceState(null, '', '/page');
  });

  it('on return with ?tollwall=canceled: just cleans the URL', async () => {
    history.replaceState(null, '', '/page?tollwall=canceled');
    mockApi();
    const purchased = vi.fn();
    client.on('purchase', purchased);
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    expect(location.search).toBe('');
    expect(purchased).not.toHaveBeenCalled();
    expect(host()).toBeNull();
  });
});
