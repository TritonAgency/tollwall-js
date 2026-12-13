import { vi } from 'vitest';
import type { CustomerInfo, SdkConfig } from '../src/types';

export const PK = 'tw_pk_test_' + 'a'.repeat(32);
export const PAY = 'https://pay.tollwall.com';

export const CONFIG: SdkConfig = {
  project: { id: 'prj_x', name: 'Demo' },
  environment: 'test',
  entitlements: [{ identifier: 'pro', name: 'Pro' }],
  products: [{
    identifier: 'plus_monthly', name: 'Plus monthly', type: 'subscription',
    price: { amount_cents: 400, currency: 'usd', interval: 'month', interval_count: 1, trial_days: 0, formatted: '$4.00', formatted_period: '$4.00 / month' },
    entitlements: ['pro'], stores: ['test'],
  }],
  offerings: [{ identifier: 'default', is_default: true, packages: [{ identifier: 'monthly', product_identifier: 'plus_monthly' }] }],
  paywalls: [
    { id: 'pw_gated', identifier: 'gated', gated: true, close_button: true, url: PAY + '/p/pw_gated' },
    { id: 'pw_soft', identifier: 'soft', gated: false, url: PAY + '/p/pw_soft' },
    { id: 'pw_locked', identifier: 'locked', gated: true, close_button: false, url: PAY + '/p/pw_locked' },
  ],
  placements: [
    { name: 'export', rules: [{ id: 'rule_export', conditions: {}, skip_if_entitled: ['pro'], variants: [{ id: 'var_a', weight: 100, paywall_id: 'pw_gated' }] }] },
    { name: 'soft', rules: [{ id: 'rule_soft', conditions: {}, skip_if_entitled: ['pro'], variants: [{ id: 'var_a', weight: 100, paywall_id: 'pw_soft' }] }] },
    { name: 'read_article', rules: [{ id: 'rule_read', conditions: { all: [{ attr: 'params.article_index', op: 'gte', value: 3 }] }, skip_if_entitled: ['pro'], variants: [{ id: 'var_a', weight: 100, paywall_id: 'pw_gated' }] }] },
    { name: 'vip_only', rules: [{ id: 'rule_vip', conditions: { all: [{ attr: 'user.plan', op: 'eq', value: 'free' }] }, skip_if_entitled: [], variants: [{ id: 'var_a', weight: 100, paywall_id: 'pw_gated' }] }] },
    { name: 'locked', rules: [{ id: 'rule_locked', conditions: {}, skip_if_entitled: ['pro'], variants: [{ id: 'var_a', weight: 100, paywall_id: 'pw_locked' }] }] },
    { name: 'holdout', rules: [{ id: 'rule_hold', conditions: {}, skip_if_entitled: [], variants: [{ id: 'var_h', weight: 100, paywall_id: null }] }] },
  ],
};

export function info(user: string, entitled = false, expiresAt: string | null = null): CustomerInfo {
  return {
    app_user_id: user, environment: 'test',
    entitlements: entitled ? { pro: { active: true, product_identifier: 'plus_monthly', store: 'test', period_type: 'normal', purchased_at: '2026-01-01T00:00:00Z', expires_at: expiresAt, will_renew: true } } : {},
    active_entitlements: entitled ? ['pro'] : [],
    purchases: [], as_of: new Date().toISOString(),
  };
}

export interface Call { method: string; path: string; body: any; headers: Record<string, string> }
export type Handler = (call: Call) => { status?: number; json?: unknown; etag?: string } | Promise<never> | undefined;

/** Replaces global fetch. `handler` answers a call or returns undefined for the defaults. */
export function mockApi(handler: Handler = () => undefined, state: { entitled: boolean } = { entitled: false }) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const call: Call = {
      method: init.method || 'GET', path: u.pathname.replace('/v1/sdk', ''),
      body: init.body ? JSON.parse(String(init.body)) : null, headers: (init.headers || {}) as Record<string, string>,
    };
    calls.push(call);
    let r = await handler(call);
    if (!r) {
      const user = call.body?.app_user_id || decodeURIComponent(call.path.split('/')[2] || '');
      if (call.path === '/config') r = call.headers['If-None-Match'] === '"v1"' ? { status: 304 } : { json: CONFIG, etag: '"v1"' };
      else if (call.path === '/events') r = { json: { accepted: call.body.events.length } };
      else if (call.path.endsWith('/manage-session')) r = { status: 201, json: { url: PAY + '/manage/ms_abc', expires_at: new Date(Date.now() + 600000).toISOString() } };
      else if (call.path === '/checkout') r = { json: { store: 'test', token: 'tok_1', checkout_id: 'chk_1', product: CONFIG.products[0] } };
      else if (call.path === '/purchases/test') { if (call.body.outcome === 'success') state.entitled = true; r = { json: info(user, state.entitled) }; }
      else r = { json: info(user, state.entitled) };
    }
    const status = r.status || 200;
    return {
      ok: status >= 200 && status < 300, status,
      headers: { get: (h: string) => (h.toLowerCase() === 'etag' ? r!.etag || null : null) },
      json: async () => { if (r!.json === undefined) throw new Error('no body'); return r!.json; },
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn, state, count: (path: string, method?: string) => calls.filter((c) => c.path.startsWith(path) && (!method || c.method === method)).length };
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Lets pending promise chains (mocked fetches included) settle. */
export async function settle(rounds = 8) { for (let i = 0; i < rounds; i++) await tick(); }
