// Signed user ids, manage links, the unload beacon, and the capped (empty) CustomerInfo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TollwallClient } from '../src/core';
import { TollwallError, UserSignatureError } from '../src/types';
import { CONFIG, PAY, PK, info, mockApi, settle } from './helpers';

const PREFIX = 'tollwall:' + PK.slice(6, 19) + ':';
const SIG = 'a'.repeat(64);
const HEADER = 'X-Tollwall-User-Signature';
let client: TollwallClient;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  client = new TollwallClient();
});
afterEach(() => { client.destroy(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('user signatures', () => {
  it('sends the signature as a header on every request for a named user', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    await client.restore();
    await client.setAttributes({ plan: 'team' });
    await client.getManageUrl();
    expect(api.calls.length).toBeGreaterThanOrEqual(5);
    expect(api.calls.every((c) => c.headers[HEADER] === SIG)).toBe(true);
  });

  it('never signs an anonymous id', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, userSignature: SIG, declarative: false }); // no appUserId: the signature has nothing to sign
    await settle();
    await client.getCustomerInfo({ forceRefresh: true });
    expect(api.calls.some((c) => HEADER in c.headers)).toBe(false);
  });

  it('identify takes a signature and keeps it for later calls, in memory only', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    await client.identify('u_7', { plan: 'pro' }, { userSignature: SIG });
    const call = api.calls.find((c) => c.path === '/identify')!;
    expect(call.headers[HEADER]).toBe(SIG);
    expect(call.body.app_user_id).toBe('u_7');
    await client.getCustomerInfo({ forceRefresh: true });
    expect(api.calls[api.calls.length - 1].headers[HEADER]).toBe(SIG);

    // Nothing about the signature is written to storage.
    const stored = Object.keys(localStorage).map((k) => k + '=' + localStorage.getItem(k)).join('\n') + Object.keys(sessionStorage).join('\n');
    expect(stored).not.toContain(SIG);
    expect(stored).not.toContain('sig:');
  });

  it('after a reload without a signature: same user, cached entitlements, unsigned requests, one warning', async () => {
    const required = (entitled: boolean) => mockApi((c) => {
      if (c.path === '/config') return { json: { ...CONFIG, signed_user_ids_required: true }, etag: '"s"' };
      if (!c.headers[HEADER] && c.path !== '/events') return { status: 401, json: { error: { code: 'user_signature_required', message: 'sign it' } } };
      return undefined;
    }, { entitled });
    required(true);
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    await client.identify('u_7', undefined, { userSignature: SIG });
    expect(client.hasEntitlement('pro')).toBe(true);

    const next = required(true);
    localStorage.removeItem(PREFIX + 'config'); // force a config read on the "new page"
    const reloaded = new TollwallClient();
    reloaded.configure({ apiKey: PK, declarative: false }); // the site forgot to pass the signature
    await settle();
    expect(reloaded.appUserId).toBe('u_7');
    expect(next.calls.some((c) => HEADER in c.headers)).toBe(false);
    expect(reloaded.hasEntitlement('pro')).toBe(true); // from the cache
    await expect(reloaded.getCustomerInfo({ forceRefresh: true })).rejects.toBeInstanceOf(UserSignatureError);
    expect((await reloaded.getCustomerInfo()).active_entitlements).toEqual(['pro']);
    expect((await reloaded.register('export')).outcome).toBe('allowed');
    expect(warn.mock.calls.filter((c) => String(c[1]).includes('requires signed user ids')).length).toBe(1);
    reloaded.destroy();
  });

  it('the next page load signs again when the site passes the signature', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_7', userSignature: SIG, declarative: false });
    await settle();
    const next = mockApi();
    const reloaded = new TollwallClient();
    reloaded.configure({ apiKey: PK, appUserId: 'u_7', userSignature: SIG, declarative: false });
    await reloaded.getCustomerInfo({ forceRefresh: true });
    expect(next.calls.every((c) => c.headers[HEADER] === SIG)).toBe(true);
    reloaded.destroy();
  });

  it('does not carry one user\'s signature over to another user', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    await client.identify('u_2');
    expect(HEADER in api.calls.find((c) => c.path === '/identify')!.headers).toBe(false);
    await client.getCustomerInfo({ forceRefresh: true });
    expect(HEADER in api.calls[api.calls.length - 1].headers).toBe(false);
  });

  it('reset forgets the signature', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    await client.reset();
    expect(HEADER in api.calls[api.calls.length - 1].headers).toBe(false);
  });

  it.each(['invalid_user_signature', 'user_signature_required'])('401 %s is a typed error and leaves the cached entitlements alone', async (code) => {
    mockApi(undefined, { entitled: true });
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    expect(client.hasEntitlement('pro')).toBe(true);
    const seen = vi.fn();
    client.on('customerInfo', seen);
    mockApi((c) => (c.path.startsWith('/customers/') ? { status: 401, json: { error: { code, message: 'nope' } } } : undefined));
    const err = await client.getCustomerInfo({ forceRefresh: true }).catch((e) => e);
    expect(err).toBeInstanceOf(UserSignatureError);
    expect(err).toBeInstanceOf(TollwallError);
    expect(err.code).toBe(code);
    expect(err.status).toBe(401);
    expect(client.hasEntitlement('pro')).toBe(true);
    expect(JSON.parse(localStorage.getItem(PREFIX + 'info:u_1')!).data.active_entitlements).toEqual(['pro']);
    expect(seen).not.toHaveBeenCalled();
    // The entitled customer still passes while the signature is being rejected.
    expect((await client.register('export')).outcome).toBe('allowed');
  });

  it('warns once when the project requires signed ids and a named user has none', async () => {
    mockApi((c) => (c.path === '/config' ? { json: { ...CONFIG, signed_user_ids_required: true }, etag: '"s"' } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.register('nothing');
    const hits = () => warn.mock.calls.filter((c) => String(c[1]).includes('requires signed user ids')).length;
    expect(hits()).toBe(1);
  });

  it('does not warn for an anonymous user or a signed one', async () => {
    mockApi((c) => (c.path === '/config' ? { json: { ...CONFIG, signed_user_ids_required: true }, etag: '"s"' } : undefined));
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    expect(warn.mock.calls.some((c) => String(c[1]).includes('requires signed user ids'))).toBe(false);
  });
});

describe('manage links', () => {
  it('getManageUrl mints a link for the current user', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    expect(await client.getManageUrl()).toBe(PAY + '/manage/ms_abc');
    const call = api.calls[api.calls.length - 1];
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/customers/' + encodeURIComponent(client.appUserId) + '/manage-session');
  });

  it('rejects with a typed error on 403 user_signature_required', async () => {
    mockApi((c) => (c.path.endsWith('/manage-session') ? { status: 403, json: { error: { code: 'user_signature_required', message: 'A manage link needs proof' } } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const err = await client.getManageUrl().catch((e) => e);
    expect(err).toBeInstanceOf(UserSignatureError);
    expect(err.code).toBe('user_signature_required');
    expect(err.status).toBe(403);
  });

  it('refuses a link that is not https', async () => {
    mockApi((c) => (c.path.endsWith('/manage-session') ? { status: 201, json: { url: 'javascript:alert(1)' } } : undefined));
    client.configure({ apiKey: PK, declarative: false });
    await expect(client.getManageUrl()).rejects.toBeInstanceOf(TollwallError);
  });

  it('openManage opens the tab synchronously, then points it at the link', async () => {
    mockApi();
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    const tab = { closed: false, opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockImplementation(() => tab as unknown as Window);
    const done = client.openManage();
    expect(open).toHaveBeenCalledWith('', '_blank'); // before any await: still inside the user gesture
    expect(tab.location.replace).not.toHaveBeenCalled();
    await done;
    expect(tab.location.replace).toHaveBeenCalledWith(PAY + '/manage/ms_abc');
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('openManage closes the blank tab and rejects when no link can be made', async () => {
    mockApi((c) => (c.path.endsWith('/manage-session') ? { status: 403, json: { error: { code: 'user_signature_required', message: 'no' } } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const tab = { closed: false, opener: null, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, 'open').mockImplementation(() => tab as unknown as Window);
    await expect(client.openManage()).rejects.toBeInstanceOf(UserSignatureError);
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.replace).not.toHaveBeenCalled();
  });

  it('openManage uses the current tab when the popup is blocked', async () => {
    mockApi();
    client.configure({ apiKey: PK, declarative: false });
    vi.spyOn(window, 'open').mockImplementation(() => null);
    const navigate = vi.fn();
    (client as unknown as { navigate: (url: string) => void }).navigate = navigate;
    await client.openManage();
    expect(navigate).toHaveBeenCalledWith(PAY + '/manage/ms_abc');
  });
});

describe('events', () => {
  const hide = () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  };

  it('flushes with sendBeacon and ?pk= when the page is hidden', async () => {
    const api = mockApi();
    const beacon = vi.fn((_url: string, _body: string) => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    client.configure({ apiKey: PK, appUserId: 'u_1', userSignature: SIG, declarative: false });
    await settle();
    await client.register('holdout');
    hide();
    await settle();
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, body] = beacon.mock.calls[0];
    expect(url).toBe('https://api.tollwall.com/v1/sdk/events?pk=' + PK);
    expect(typeof body).toBe('string'); // text/plain: no preflight
    const sent = JSON.parse(body);
    expect(sent.app_user_id).toBe('u_1');
    expect(sent.user_signature).toBe(SIG); // a beacon has no headers
    expect(sent.events.map((e: { name: string }) => e.name)).toEqual(['placement_registered', 'holdout']);
    expect(api.count('/events')).toBe(0);
  });

  it('falls back to a keepalive fetch when the beacon is refused', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.register('holdout');
    hide();
    await settle();
    expect(api.count('/events')).toBe(1);
    const init = api.fn.mock.calls.find(([u]) => String(u).endsWith('/events'))![1] as RequestInit;
    expect(init.keepalive).toBe(true);
  });

  it('does not retry events the API dropped (202)', async () => {
    const api = mockApi((c) => (c.path === '/events' ? { status: 202, json: { accepted: 0, dropped: c.body.events.length } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.register('holdout');
    await new Promise((r) => setTimeout(r, 2200));
    expect(api.count('/events')).toBe(1);
    await new Promise((r) => setTimeout(r, 2200));
    expect(api.count('/events')).toBe(1);
  }, 10000);

  it('drops params over 1 kB but keeps the event', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.register('nothing', { blob: 'é'.repeat(600) }); // 1200 bytes in UTF-8
    await client.register('nothing', { ok: 1 });
    await new Promise((r) => setTimeout(r, 2200));
    const events = api.calls.filter((c) => c.path === '/events').flatMap((c) => c.body.events);
    expect(events.length).toBe(2);
    expect(events[0].params).toBeUndefined();
    expect(events[1].params).toEqual({ ok: 1 });
  });
});

describe('volume cap', () => {
  it('treats the empty CustomerInfo as "no entitlements" and still shows the paywall', async () => {
    mockApi((c) => (c.path.startsWith('/customers/') ? { json: { app_user_id: 'u_new', environment: 'test', entitlements: {}, active_entitlements: [], purchases: [], as_of: new Date().toISOString() } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_new', declarative: false });
    const got = await client.getCustomerInfo();
    expect(got.active_entitlements).toEqual([]);
    expect(got.management_url).toBeUndefined();
    expect(client.hasEntitlement('pro')).toBe(false);
    expect((await client.register('read_article', { article_index: 1 })).outcome).toBe('allowed');
  });

  it('tolerates a bare answer', async () => {
    mockApi((c) => (c.path.startsWith('/customers/') ? { json: { as_of: 'x' } } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_new', declarative: false });
    const got = await client.getCustomerInfo();
    expect(got).toMatchObject({ app_user_id: 'u_new', entitlements: {}, active_entitlements: [], purchases: [] });
    expect(client.hasEntitlement('pro')).toBe(false);
    expect(info('x').purchases).toEqual([]);
  });
});
