import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FRESH_MS, INFO_FRESH_MS, TollwallClient } from '../src/core';
import { TollwallError } from '../src/types';
import { CONFIG, PK, info, mockApi, settle } from './helpers';

const PREFIX = 'tollwall:' + PK.slice(6, 19) + ':';
let client: TollwallClient;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  client = new TollwallClient();
});
afterEach(() => { client.destroy(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('configure', () => {
  it('rejects anything that is not a public key', () => {
    mockApi();
    expect(() => client.configure({ apiKey: 'tw_sk_test_' + 'a'.repeat(32) })).toThrow(TollwallError);
    expect(() => client.configure({ apiKey: '' })).toThrow(/public key/);
    expect(client.isConfigured).toBe(false);
  });

  it('creates an anonymous id once and keeps it across page loads', async () => {
    mockApi();
    client.configure({ apiKey: PK, declarative: false });
    const id = client.appUserId;
    expect(id).toMatch(/^\$tw_anon:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    await settle();
    const again = new TollwallClient();
    again.configure({ apiKey: PK, declarative: false });
    expect(again.appUserId).toBe(id);
  });

  it('sends the key, platform and SDK version, and never cookies', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    const call = api.calls.find((c) => c.path === '/config')!;
    expect(call.headers.Authorization).toBe('Bearer ' + PK);
    expect(call.headers['X-Tollwall-Platform']).toBe('web');
    expect(call.headers['X-Tollwall-Sdk-Version']).toMatch(/^\d+\.\d+\.\d+/);
    expect((api.fn.mock.calls[0][1] as RequestInit).credentials).toBe('omit');
    expect(api.fn.mock.calls.every(([url]) => String(url).startsWith('https://api.tollwall.com/v1/sdk/'))).toBe(true);
  });

  it('moves anonymous purchases to the named user', async () => {
    mockApi();
    client.configure({ apiKey: PK, declarative: false });
    const anon = client.appUserId;
    await settle();
    const api = mockApi();
    const next = new TollwallClient();
    next.configure({ apiKey: PK, appUserId: 'u_9', declarative: false });
    await settle();
    expect(api.calls.find((c) => c.path === '/identify')!.body).toEqual({ app_user_id: 'u_9', anonymous_id: anon });
    expect(localStorage.getItem(PREFIX + 'anon')).toBeNull();
  });
});

describe('config cache', () => {
  it('is fetched once, stored with its ETag, then revalidated with If-None-Match', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.register('export_missing');
    await client.register('export_missing');
    expect(api.count('/config')).toBe(1);
    expect(JSON.parse(localStorage.getItem(PREFIX + 'config')!).etag).toBe('"v1"');

    vi.setSystemTime(Date.now() + CONFIG_FRESH_MS + 1);
    await client.register('export_missing');
    expect(api.count('/config')).toBe(2);
    expect(api.calls.filter((c) => c.path === '/config')[1].headers['If-None-Match']).toBe('"v1"');
    // A 304 keeps the data and renews the freshness window.
    await client.register('export_missing');
    expect(api.count('/config')).toBe(2);
  });

  it('is reused from localStorage by the next page load', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    const api = mockApi();
    const next = new TollwallClient();
    next.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    expect((await next.register('nothing')).outcome).toBe('allowed');
    expect(api.count('/config')).toBe(0);
  });

  it('serves the stale copy when revalidation fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    vi.setSystemTime(Date.now() + CONFIG_FRESH_MS + 1);
    mockApi((c) => (c.path === '/config' ? Promise.reject(new TypeError('offline')) : undefined));
    const feature = vi.fn();
    expect((await client.register('holdout', {}, feature)).outcome).toBe('holdout');
    expect(feature).toHaveBeenCalledTimes(1);
  });
});

describe('fail open', () => {
  it('runs the feature when the config cannot be loaded', async () => {
    mockApi((c) => (c.path === '/config' ? Promise.reject(new TypeError('offline')) : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const feature = vi.fn();
    const r = await client.register('export', {}, feature);
    expect(r.outcome).toBe('error');
    expect(r.error).toBeInstanceOf(TollwallError);
    expect((r.error as TollwallError).code).toBe('network');
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('runs the feature when the API answers 500 and nothing is cached', async () => {
    mockApi(() => ({ status: 500, json: { error: { code: 'internal', message: 'boom' } } }));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const feature = vi.fn();
    expect((await client.register('export', feature)).outcome).toBe('error');
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('runs the feature when register is called before configure', async () => {
    const feature = vi.fn();
    expect((await client.register('export', {}, feature)).outcome).toBe('error');
    expect(feature).toHaveBeenCalledTimes(1);
  });

  it('survives a feature that throws', async () => {
    mockApi();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const r = await client.register('nothing', () => { throw new Error('host bug'); });
    expect(r.outcome).toBe('allowed');
  });
});

describe('CustomerInfo cache', () => {
  it('is fresh for 5 minutes, then refetched', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    expect(api.count('/customers/u_1', 'GET')).toBe(1);
    await client.getCustomerInfo();
    vi.setSystemTime(Date.now() + INFO_FRESH_MS - 1000);
    await client.getCustomerInfo();
    expect(api.count('/customers/u_1', 'GET')).toBe(1);
    vi.setSystemTime(Date.now() + 2000);
    await client.getCustomerInfo();
    expect(api.count('/customers/u_1', 'GET')).toBe(2);
  });

  it('forceRefresh always goes to the network', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    await client.getCustomerInfo({ forceRefresh: true });
    expect(api.count('/customers/u_1', 'GET')).toBe(2);
  });

  it('answers hasEntitlement synchronously from the stored copy on the next page load', async () => {
    mockApi(undefined, { entitled: true });
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    expect(client.hasEntitlement('pro')).toBe(false); // nothing cached yet
    await settle();
    expect(client.hasEntitlement('pro')).toBe(true);
    mockApi(() => Promise.reject(new TypeError('offline')));
    const next = new TollwallClient();
    next.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    expect(next.hasEntitlement('pro')).toBe(true);
    expect(next.hasEntitlement('other')).toBe(false);
    expect((await next.getCustomerInfo()).active_entitlements).toEqual(['pro']); // stale copy while offline
    await expect(next.getCustomerInfo({ forceRefresh: true })).rejects.toBeInstanceOf(TollwallError);
  });

  it('does not trust a cached entitlement past its expires_at', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const soon = new Date(Date.now() + 60000).toISOString();
    const api = mockApi((c) => (c.path.startsWith('/customers/') ? { json: info('u_1', true, soon) } : undefined));
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    expect(client.hasEntitlement('pro')).toBe(true);
    vi.setSystemTime(Date.now() + 61000);
    expect(client.hasEntitlement('pro')).toBe(false);
    await client.getCustomerInfo(); // well inside 5 minutes, but a period ended: refetch
    expect(api.count('/customers/u_1', 'GET')).toBe(2);
  });

  it('keeps one user from reading another user\'s copy', async () => {
    mockApi(undefined, { entitled: true });
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    mockApi(() => Promise.reject(new TypeError('offline')));
    const next = new TollwallClient();
    next.configure({ apiKey: PK, appUserId: 'u_2', declarative: false });
    expect(next.hasEntitlement('pro')).toBe(false);
  });

  it('emits customerInfo only when something changed', async () => {
    const api = mockApi();
    const seen = vi.fn();
    client.on('customerInfo', seen);
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    await settle();
    expect(seen).toHaveBeenCalledTimes(1);
    await client.getCustomerInfo({ forceRefresh: true });
    expect(seen).toHaveBeenCalledTimes(1);
    api.state.entitled = true;
    await client.getCustomerInfo({ forceRefresh: true });
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen.mock.calls[1][0].active_entitlements).toEqual(['pro']);
  });

  it('reset starts a new anonymous user with an empty cache', async () => {
    const api = mockApi(undefined, { entitled: true });
    client.configure({ apiKey: PK, declarative: false });
    await settle();
    const before = client.appUserId;
    expect(client.hasEntitlement('pro')).toBe(true);
    api.state.entitled = false;
    await client.reset();
    expect(client.appUserId).not.toBe(before);
    expect(client.appUserId.startsWith('$tw_anon:')).toBe(true);
    expect(client.hasEntitlement('pro')).toBe(false);
    expect(localStorage.getItem(PREFIX + 'info:' + before)).toBeNull();
  });
});

describe('register without a paywall', () => {
  it('allows a placement that is not configured and one whose rule does not match', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const feature = vi.fn();
    expect(await client.register('unknown', {}, feature)).toEqual({ placement: 'unknown', outcome: 'allowed' });
    expect((await client.register('read_article', { article_index: 2 }, feature)).outcome).toBe('allowed');
    expect(feature).toHaveBeenCalledTimes(2);
  });

  it('skips the paywall for an entitled customer', async () => {
    mockApi(undefined, { entitled: true });
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    expect((await client.register('export')).outcome).toBe('allowed');
  });

  it('reports a holdout and still runs the feature', async () => {
    const api = mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false });
    const feature = vi.fn();
    expect(await client.register('holdout', feature)).toEqual({ placement: 'holdout', outcome: 'holdout', variantId: 'var_h' });
    expect(feature).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 2100));
    const sent = api.calls.filter((c) => c.path === '/events').flatMap((c) => c.body.events).filter((e: any) => e.placement === 'holdout').map((e: any) => e.name);
    expect(sent).toEqual(['placement_registered', 'holdout']);
  });

  it('feeds attributes to rules as user.*', async () => {
    mockApi();
    client.configure({ apiKey: PK, appUserId: 'u_1', declarative: false, attributes: { plan: 'team' } });
    await settle();
    expect((await client.register('vip_only')).outcome).toBe('allowed');
    expect(CONFIG.placements.length).toBeGreaterThan(0);
  });
});
