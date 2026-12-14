// The TollWall client: identity, cached config and CustomerInfo, placement registration, the
// paywall overlay and the purchase flows.
import type { AnalyticsEvent, AnalyticsEventName, AnalyticsListener, AnalyticsProperties } from './analytics';
import { createApi, VERSION, type ApiClient } from './api';
import { attachDom, type DomBinding } from './dom';
import { evaluatePlacement } from './evaluate';
import { EventQueue, type SdkEvent } from './events';
import { createStore, type Store } from './storage';
import { openOverlay, showVeil } from './ui';
import {
  TollwallError,
  type Attributes, type ConfigureOptions, type CustomerInfo, type EventMap, type EventName, type IdentifyOptions,
  type Outcome, type Params, type PaywallRef, type Product, type RegisterResult, type SdkConfig,
} from './types';

export const CONFIG_FRESH_MS = 60 * 1000;
export const INFO_FRESH_MS = 5 * 60 * 1000;
const ANON = '$tw_anon:';
const RETURN_PARAM = 'tollwall';
const KEY_RE = /^tw_pk_(live|test)_[a-z2-7]{32}$/;

interface Cached<T> { at: number; data: T; etag?: string | null }
interface Pending { placement: string | null; params: Params; product: string; el?: number; at: number }
interface CheckoutResponse { store: string; url?: string; token?: string; checkout_id: string; product?: Product }
type Listener<K extends EventName> = (payload: EventMap[K]) => void;

function uuid(): string {
  const c = globalThis.crypto;
  if (c && c.randomUUID) return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const x = Array.from(b, (n) => (n + 256).toString(16).slice(1)).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const warn = (...a: unknown[]) => { try { console.warn('[TollWall]', ...a); } catch { /* no console */ } };
const asError = (e: unknown) => (e instanceof Error ? e : new TollwallError('internal', String(e)));

export class TollwallClient {
  readonly version = VERSION;
  private opts: ConfigureOptions | null = null;
  private api!: ApiClient;
  private local!: Store;
  private session!: Store;
  private events!: EventQueue;
  private dom: DomBinding | null = null;
  private userId = '';
  private signature: string | null = null;
  private warnedUnsigned = false;
  private attrs: Attributes = {};
  private config: Cached<SdkConfig> | null = null;
  private info: Cached<CustomerInfo> | null = null;
  private infoFlight: Promise<CustomerInfo> | null = null;
  private configFlight: Promise<SdkConfig> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private presenting = false;
  private listeners: { [K in EventName]?: Listener<K>[] } = {};
  private analytics: AnalyticsListener[] = [];
  private unbind: (() => void) | null = null;
  private dismiss: (() => void) | null = null;

  /** True once `configure` has run. */
  get isConfigured(): boolean { return !!this.opts; }
  /** The current app user id (`$tw_anon:<uuid>` for anonymous visitors). */
  get appUserId(): string { return this.userId; }

  configure(options: ConfigureOptions): void {
    if (!options || !KEY_RE.test(String(options.apiKey || ''))) {
      throw new TollwallError('invalid_api_key', 'Tollwall.configure needs a public key (tw_pk_live_… or tw_pk_test_…). Never use a secret key in a browser.');
    }
    this.teardown();
    this.opts = { ...options };
    const sig = () => this.currentSignature();
    this.api = createApi(options.apiOrigin || 'https://api.tollwall.com', options.apiKey, sig);
    const prefix = 'tollwall:' + options.apiKey.slice(6, 19) + ':';
    this.local = createStore('localStorage', prefix);
    this.session = createStore('sessionStorage', prefix);
    this.events = new EventQueue(this.api, () => this.userId, sig, (ev) => { if (ev.name !== 'restore') this.report(ev.name as AnalyticsEventName, ev); });
    this.config = this.local.get<Cached<SdkConfig>>('config');

    const anon = this.local.get<string>('anon');
    const stored = this.local.get<string>('user');
    let merge: string | null = null;
    if (options.appUserId) {
      this.userId = String(options.appUserId);
      if (anon && !this.userId.startsWith(ANON)) merge = anon; // carry anonymous purchases over
      this.local.set('user', this.userId);
    } else if (stored) {
      this.userId = stored;
    } else {
      this.userId = anon || ANON + uuid();
      this.local.set('anon', this.userId);
    }
    this.loadUserCache();
    // The signature lives in memory only: the site supplies it on every page load.
    this.signature = options.appUserId && options.userSignature ? String(options.userSignature) : null;
    if (options.attributes) this.attrs = { ...this.attrs, ...options.attributes };

    if (typeof document !== 'undefined') {
      if (options.declarative !== false) this.dom = attachDom(this);
      const onHide = () => { if (document.visibilityState === 'hidden') void this.events.flush(true); };
      const onShow = () => { if (document.visibilityState === 'visible' && this.infoStale()) void this.refreshInfo().catch(() => {}); };
      const onPageHide = () => void this.events.flush(true);
      document.addEventListener('visibilitychange', onHide);
      document.addEventListener('visibilitychange', onShow);
      window.addEventListener('pagehide', onPageHide);
      this.unbind = () => {
        document.removeEventListener('visibilitychange', onHide);
        document.removeEventListener('visibilitychange', onShow);
        window.removeEventListener('pagehide', onPageHide);
      };
    }
    this.applyInfo(false);

    // Warm up in the background; nothing here may throw into the host page.
    void this.getConfig().catch(() => {});
    const first = merge
      ? this.identifyRequest(this.userId, merge, options.attributes, this.signature)
      : options.attributes
        ? this.setAttributes(options.attributes)
        : this.getCustomerInfo();
    void first.catch(() => {}).then(() => { this.markReady(); return this.resumeFromReturn(); }).catch(() => {});
  }

  /** Switches to a known user. Purchases made anonymously in this browser move to that user. */
  async identify(appUserId: string, attributes?: Attributes, options: IdentifyOptions = {}): Promise<CustomerInfo> {
    this.need();
    const id = String(appUserId || '');
    if (!id) throw new TollwallError('invalid_app_user_id', 'identify needs an app user id');
    const anon = this.local.get<string>('anon');
    // Without a new signature, keep the one this id already has; never send another id's.
    const sig = options.userSignature || (id === this.userId ? this.signature : null);
    return this.identifyRequest(id, anon && !id.startsWith(ANON) ? anon : null, attributes, sig || null);
  }

  /** Merges customer attributes (`null` deletes a key). Rules read them as `user.<key>`. */
  async setAttributes(attributes: Attributes): Promise<CustomerInfo> {
    this.need();
    this.attrs = { ...this.attrs, ...attributes };
    for (const k of Object.keys(this.attrs)) if (this.attrs[k] === null) delete this.attrs[k];
    this.local.set('attrs:' + this.userId, this.attrs);
    const user = this.userId;
    const res = await this.api.request<CustomerInfo>('POST', `/customers/${encodeURIComponent(user)}/attributes`, { attributes });
    return this.setInfo(res.data as CustomerInfo, user);
  }

  /** CustomerInfo, from cache when it is under 5 minutes old. Falls back to a stale copy when offline. */
  async getCustomerInfo(options: { forceRefresh?: boolean } = {}): Promise<CustomerInfo> {
    this.need();
    if (!options.forceRefresh && this.info && !this.infoStale()) return this.info.data;
    try {
      return await this.refreshInfo();
    } catch (e) {
      if (this.info && !options.forceRefresh) return this.info.data;
      throw e;
    }
  }

  /** Synchronous, from the cached CustomerInfo. False until the first CustomerInfo has loaded. */
  hasEntitlement(identifier: string): boolean {
    return this.activeEntitlements().indexOf(identifier) >= 0;
  }

  /**
   * A fresh link to this customer's subscription page. Valid for 10 minutes and bound to the
   * first browser that opens it, so open it right away. Rejects with `UserSignatureError`
   * (`user_signature_required`) for a named user without a signature.
   */
  async getManageUrl(): Promise<string> {
    this.need();
    const res = await this.api.request<{ url: string }>('POST', `/customers/${encodeURIComponent(this.userId)}/manage-session`, {});
    const url = res.data && res.data.url;
    if (!url || !/^https:\/\//.test(url)) throw new TollwallError('internal', 'Unexpected manage-session response');
    return url;
  }

  /**
   * Opens the subscription page in a new tab. Call it directly from a click handler: the tab is
   * opened right away (so popup blockers allow it) and pointed at the page once the link exists.
   */
  async openManage(): Promise<void> {
    this.need();
    let tab: Window | null = null;
    try { tab = window.open('', '_blank'); } catch { /* blocked */ }
    try {
      const url = await this.getManageUrl();
      if (tab && !tab.closed) {
        try { tab.opener = null; } catch { /* ignore */ }
        tab.location.replace(url);
      } else {
        this.navigate(url); // no new tab allowed: use this one
      }
    } catch (e) {
      try { if (tab) tab.close(); } catch { /* ignore */ }
      throw e;
    }
  }

  /** Re-reads store state for this customer's known subscriptions. */
  async restore(): Promise<CustomerInfo> {
    this.need();
    const user = this.userId;
    this.events.track('restore');
    try {
      const res = await this.api.request<CustomerInfo>('POST', '/restore', { app_user_id: user });
      return this.setInfo(res.data as CustomerInfo, user);
    } finally {
      // Reported once the restore is done, so `entitlements` is the restored set.
      this.report('restore', {});
    }
  }

  /**
   * Forgets this browser's user and caches and starts over with a new anonymous id.
   * Call it on sign-out.
   */
  async reset(): Promise<CustomerInfo> {
    this.need();
    this.local.remove('info:' + this.userId);
    this.local.remove('attrs:' + this.userId);
    this.local.remove('user');
    this.signature = null;
    this.userId = ANON + uuid();
    this.local.set('anon', this.userId);
    this.attrs = {};
    this.info = null;
    this.infoFlight = null;
    this.applyInfo(true);
    return this.getCustomerInfo({ forceRefresh: true });
  }

  /**
   * Registers a placement. Runs `feature` when the customer may pass: no paywall applies, they are
   * in a holdout, they purchased or restored, they dismissed a paywall that is not gated, or
   * TollWall could not be reached (the SDK fails open).
   */
  async register(placement: string, params?: Params | (() => unknown), feature?: () => unknown): Promise<RegisterResult> {
    if (typeof params === 'function') { feature = params; params = undefined; }
    const p: Params = params && typeof params === 'object' ? params : {};
    const name = String(placement);
    const run = (r: Omit<RegisterResult, 'placement'>, allow: boolean): RegisterResult => {
      if (allow && feature) { try { feature(); } catch (e) { try { console.error(e); } catch { /* ignore */ } } }
      return { placement: name, ...r };
    };
    if (!this.opts) {
      warn('register("' + name + '") before configure(): letting it through.');
      return run({ outcome: 'error', error: new TollwallError('not_configured', 'Call Tollwall.configure first') }, true);
    }
    if (this.presenting) return run({ outcome: 'declined' }, false);
    try {
      const user = this.userId;
      const [config] = await Promise.all([this.getConfig(), this.getCustomerInfo()]);
      const found = config.placements.find((x) => x.name === name) || null;
      const ev = await evaluatePlacement({
        placement: found, active_entitlements: this.activeEntitlements(), params: p, user: this.attrs,
        device: this.device(), app_user_id: user,
      });
      const base = { placement: name, rule_id: ev.rule_id || undefined, variant_id: ev.variant_id || undefined };
      this.events.track('placement_registered', { ...base, params: p });
      if (ev.outcome === 'allow') return run({ outcome: 'allowed' }, true);
      if (ev.outcome === 'holdout') {
        this.events.track('holdout', base);
        return run({ outcome: 'holdout', variantId: ev.variant_id || undefined }, true);
      }
      const paywall = config.paywalls.find((x) => x.id === ev.paywall_id);
      if (!paywall) throw new TollwallError('invalid_paywall', 'Paywall ' + ev.paywall_id + ' is not in the SDK config');
      if (this.presenting) return run({ outcome: 'declined' }, false);
      const outcome = await this.present(paywall, name, p, ev.rule_id, ev.variant_id, config);
      return run(
        { outcome, paywallId: paywall.id, variantId: ev.variant_id || undefined },
        outcome === 'purchased' || outcome === 'error' || (outcome === 'declined' && !paywall.gated),
      );
    } catch (e) {
      warn('register("' + name + '") failed, letting it through:', e);
      return run({ outcome: 'error', error: asError(e) }, true);
    }
  }

  on<K extends EventName>(event: K, fn: Listener<K>): () => void {
    const list = (this.listeners[event] || (this.listeners[event] = [])) as Listener<K>[];
    list.push(fn);
    return () => this.off(event, fn);
  }

  off<K extends EventName>(event: K, fn: Listener<K>): void {
    const list = this.listeners[event] as Listener<K>[] | undefined;
    const i = list ? list.indexOf(fn) : -1;
    if (i >= 0) list!.splice(i, 1);
  }

  /**
   * Bring-your-own analytics (SPEC §8.3): `listener({ name, properties })` for every analytics event
   * (paywall_open, purchase_complete, entitlements_changed, …). Returns the unsubscribe function.
   */
  onEvent(listener: AnalyticsListener): () => void {
    this.analytics.push(listener);
    return () => { const i = this.analytics.indexOf(listener); if (i >= 0) this.analytics.splice(i, 1); };
  }

  private report(name: AnalyticsEventName, f: Partial<SdkEvent>): void {
    if (!this.analytics.length) return;
    const p: AnalyticsProperties = {};
    for (const k of ['placement', 'paywall_id', 'variant_id', 'rule_id', 'product_identifier'] as const) if (typeof f[k] === 'string' && f[k]) p[k] = f[k];
    if (this.opts) p.environment = this.opts.apiKey.startsWith('tw_pk_live_') ? 'live' : 'test';
    if (name === 'purchase_complete' || name === 'restore' || name === 'entitlements_changed') p.entitlements = this.activeEntitlements().slice().sort().join(',');
    const ev: AnalyticsEvent = { name, properties: p };
    for (const fn of this.analytics.slice()) {
      try { fn(ev); } catch (e) { try { console.error(e); } catch { /* ignore */ } }
    }
  }

  /** Removes every listener, timer and piece of UI this client added. The caches stay. */
  destroy(): void {
    if (this.dismiss) this.dismiss();
    if (this.events) this.events.stop();
    this.teardown();
    this.opts = null;
  }

  // ---- internals -------------------------------------------------------------------------

  private need(): void {
    if (!this.opts) throw new TollwallError('not_configured', 'Call Tollwall.configure({ apiKey }) first');
  }

  private emit<K extends EventName>(event: K, payload: EventMap[K]): void {
    for (const fn of ((this.listeners[event] || []) as Listener<K>[]).slice()) {
      try { fn(payload); } catch (e) { try { console.error(e); } catch { /* ignore */ } }
    }
  }

  private teardown(): void {
    if (this.unbind) this.unbind();
    if (this.dom) this.dom.detach();
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.unbind = null; this.dom = null; this.expiryTimer = null;
    this.info = null; this.config = null; this.infoFlight = null; this.configFlight = null; this.attrs = {};
    this.signature = null; this.warnedUnsigned = false;
  }

  private loadUserCache(): void {
    const info = this.local.get<Cached<CustomerInfo>>('info:' + this.userId);
    this.info = info && info.data && info.data.app_user_id === this.userId ? info : null;
    this.attrs = this.local.get<Attributes>('attrs:' + this.userId) || {};
  }

  /** Anonymous ids are unguessable and never signed. */
  private currentSignature(): string | null {
    return this.userId.startsWith(ANON) ? null : this.signature;
  }

  private device(): Record<string, unknown> {
    let locale: string | undefined;
    try { locale = navigator.language; } catch { /* ignore */ }
    return { platform: 'web', sdk_version: VERSION, locale };
  }

  /** Active entitlements from the cache, minus any whose period has run out since it was read. */
  private activeEntitlements(): string[] {
    const info = this.info && this.info.data;
    if (!info || !info.entitlements) return [];
    const now = Date.now();
    return Object.keys(info.entitlements).filter((id) => {
      const e = info.entitlements[id];
      return e.active && !(e.expires_at && Date.parse(e.expires_at) <= now);
    });
  }

  private infoStale(): boolean {
    if (!this.info) return true;
    const now = Date.now();
    if (now - this.info.at >= INFO_FRESH_MS || now < this.info.at) return true;
    const ents = this.info.data.entitlements || {};
    // A period ended since the copy was taken: the server may have renewed or expired it.
    return Object.keys(ents).some((id) => ents[id].active && !!ents[id].expires_at && Date.parse(ents[id].expires_at as string) <= now);
  }

  private refreshInfo(): Promise<CustomerInfo> {
    if (this.infoFlight) return this.infoFlight;
    const user = this.userId;
    const flight = this.api.request<CustomerInfo>('GET', '/customers/' + encodeURIComponent(user))
      .then((res) => this.setInfo(res.data as CustomerInfo, user))
      .finally(() => { if (this.infoFlight === flight) this.infoFlight = null; });
    this.infoFlight = flight;
    return flight;
  }

  private async identifyRequest(id: string, anonymousId: string | null, attributes: Attributes | undefined, signature: string | null): Promise<CustomerInfo> {
    const body: Record<string, unknown> = { app_user_id: id };
    if (anonymousId) body.anonymous_id = anonymousId;
    if (attributes) body.attributes = attributes;
    const res = await this.api.request<CustomerInfo>('POST', '/identify', body, { signature: id.startsWith(ANON) ? null : signature });
    if (this.userId !== id) {
      this.userId = id;
      this.infoFlight = null;
      this.loadUserCache();
    }
    this.signature = signature;
    this.local.set('user', id);
    if (anonymousId) this.local.remove('anon');
    if (attributes) {
      this.attrs = { ...this.attrs, ...attributes };
      this.local.set('attrs:' + id, this.attrs);
    }
    return this.setInfo(res.data as CustomerInfo, id);
  }

  /** Stores a CustomerInfo unless the user changed while it was in flight. */
  private setInfo(raw: CustomerInfo, forUser: string): CustomerInfo {
    // Tolerate a bare answer (e.g. the empty CustomerInfo served at a project's volume cap).
    const info: CustomerInfo = {
      ...raw, app_user_id: (raw && raw.app_user_id) || forUser,
      entitlements: (raw && raw.entitlements) || {}, active_entitlements: (raw && raw.active_entitlements) || [], purchases: (raw && raw.purchases) || [],
    };
    if (forUser !== this.userId) return info;
    const before = this.info ? JSON.stringify({ ...this.info.data, as_of: 0 }) : '';
    const entsBefore = this.info ? this.activeEntitlements().slice().sort().join(',') : null;
    this.info = { at: Date.now(), data: info };
    this.local.set('info:' + forUser, this.info);
    this.applyInfo(true);
    if (JSON.stringify({ ...info, as_of: 0 }) !== before) this.emit('customerInfo', info);
    if (entsBefore !== null && this.activeEntitlements().slice().sort().join(',') !== entsBefore) this.report('entitlements_changed', {});
    return info;
  }

  private markReady(): void {
    if (this.dom) this.dom.apply(this.activeEntitlements(), true);
  }

  private applyInfo(ready: boolean): void {
    const active = this.activeEntitlements();
    if (this.dom) this.dom.apply(active, ready || !!this.info);
    // Wake up when the nearest period ends so the page follows renewals and expirations.
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    const ents = (this.info && this.info.data.entitlements) || {};
    let next = Infinity;
    for (const id of active) {
      const t = ents[id].expires_at ? Date.parse(ents[id].expires_at as string) : NaN;
      if (t < next) next = t;
    }
    if (next < Infinity && typeof document !== 'undefined') {
      const delay = Math.min(Math.max(next - Date.now() + 1500, 1500), 2147000000);
      this.expiryTimer = setTimeout(() => {
        this.refreshInfo().catch(() => this.applyInfo(true));
      }, delay);
    }
  }

  /** The SDK config: memory or localStorage copy while fresh, otherwise revalidated with its ETag. */
  private async getConfig(): Promise<SdkConfig> {
    const cached = this.config;
    if (cached && Date.now() - cached.at < CONFIG_FRESH_MS && Date.now() >= cached.at) return cached.data;
    if (!this.configFlight) {
      const flight = this.api.request<SdkConfig>('GET', '/config', undefined, { etag: cached ? cached.etag : null, timeoutMs: 6000 })
        .then((res) => {
          const data = res.status === 304 && cached ? cached.data : res.data;
          if (!data || !Array.isArray(data.placements) || !Array.isArray(data.paywalls)) throw new TollwallError('invalid_config', 'Unexpected SDK config');
          this.config = { at: Date.now(), data, etag: res.etag || (cached && cached.etag) || null };
          if (data.signed_user_ids_required && !this.warnedUnsigned && !this.userId.startsWith(ANON) && !this.signature) {
            this.warnedUnsigned = true;
            warn('This project requires signed user ids, but "' + this.userId + '" has no userSignature. Compute it on your server and pass it to configure() or identify() on every page load.');
          }
          this.local.set('config', this.config);
          return data;
        })
        .finally(() => { if (this.configFlight === flight) this.configFlight = null; });
      this.configFlight = flight;
    }
    try {
      return await this.configFlight;
    } catch (e) {
      if (cached) return cached.data; // stale beats nothing
      throw e;
    }
  }

  private present(paywall: PaywallRef, placement: string, params: Params, ruleId: string | null, variantId: string | null, config: SdkConfig): Promise<Outcome> {
    const opts = this.opts as ConfigureOptions;
    const payOrigin = opts.payOrigin || 'https://pay.tollwall.com';
    let url: URL;
    try { url = new URL(paywall.url); } catch { url = new URL('about:blank'); }
    if (url.origin !== payOrigin) return Promise.reject(new TollwallError('invalid_paywall', 'Paywall URL is not on ' + payOrigin));
    const user = this.userId;
    url.searchParams.set('pk', opts.apiKey);
    url.searchParams.set('user', user);
    url.searchParams.set('embed', 'iframe');
    url.searchParams.set('placement', placement);

    const attribution = { placement, paywall_id: paywall.id, rule_id: ruleId || undefined, variant_id: variantId || undefined };
    const shown = { placement, paywallId: paywall.id, variantId };
    this.presenting = true;

    return new Promise<Outcome>((resolve) => {
      let busy = false;
      let done = false;
      const finish = (outcome: Outcome) => {
        if (done) return;
        done = true;
        overlay.close();
        this.presenting = false;
        this.dismiss = null;
        this.events.track('paywall_close', attribution);
        if (outcome === 'declined') this.events.track('paywall_decline', attribution);
        this.emit('paywallClose', { ...shown, outcome });
        resolve(outcome);
      };
      const granted = (info: CustomerInfo, product: string | null, store: string | null, restored: boolean): boolean => {
        if (!info || !info.active_entitlements || !info.active_entitlements.length) return false;
        if (!restored) this.events.track('purchase_complete', { ...attribution, product_identifier: product || undefined });
        this.emit('purchase', { productIdentifier: product, placement, params, store, restored, customerInfo: info });
        finish('purchased');
        return true;
      };
      const fail = (e: unknown, product?: string) => {
        if (product) this.events.track('purchase_fail', { ...attribution, product_identifier: product });
        busy = false;
        overlay.setState({ purchasing: false, error: (e instanceof TollwallError && e.status ? e.message : '') || 'Something went wrong. Please try again.' });
      };
      const purchase = async (product: string) => {
        if (!config.products.some((x) => x.identifier === product)) return;
        busy = true;
        overlay.setState({ purchasing: true });
        this.events.track('purchase_start', { ...attribution, product_identifier: product });
        try {
          const body: Record<string, unknown> = { app_user_id: user, product_identifier: product, paywall_id: paywall.id, placement };
          if (variantId) body.variant_id = variantId;
          const returnUrl = this.returnUrl();
          let res: CheckoutResponse;
          try {
            res = (await this.api.request<CheckoutResponse>('POST', '/checkout', returnUrl ? { ...body, return_url: returnUrl } : body)).data as CheckoutResponse;
          } catch (e) {
            if (!(e instanceof TollwallError) || e.code !== 'invalid_return_url') throw e;
            warn('This page is not under one of the project\'s allowed return URL prefixes; checking out without a return URL.');
            res = (await this.api.request<CheckoutResponse>('POST', '/checkout', body)).data as CheckoutResponse;
          }
          if (done) return;
          if (res.store === 'stripe' && res.url && /^https:\/\//.test(res.url)) {
            const pending: Pending = { placement, params, product, at: Date.now() };
            const el = this.dom ? this.dom.lastTriggerIndex(placement) : -1;
            if (el >= 0) pending.el = el;
            this.session.set('pending', pending);
            await this.events.flush(true);
            this.navigate(res.url);
            return; // the page is leaving; the overlay stays in its busy state
          }
          if (res.store === 'test' && res.token) {
            const info = config.products.find((x) => x.identifier === product) as Product;
            const ok = await overlay.confirmTest(res.product || info);
            if (done) return;
            overlay.setState({ purchasing: true });
            const out = await this.api.request<CustomerInfo>('POST', '/purchases/test', { app_user_id: user, token: res.token, outcome: ok ? 'success' : 'cancel' });
            if (done) return;
            if (ok) {
              const ci = this.setInfo(out.data as CustomerInfo, user);
              if (granted(ci, product, 'test', false)) return;
              throw new TollwallError('purchase_pending', 'The purchase did not grant access yet.', 400);
            }
            this.events.track('purchase_cancel', { ...attribution, product_identifier: product });
            busy = false;
            overlay.setState({ purchasing: false });
            return;
          }
          throw new TollwallError('store_unavailable', 'This product cannot be bought here.', 400);
        } catch (e) {
          if (!done) fail(e, product);
        }
      };
      const restore = async () => {
        busy = true;
        overlay.setState({ purchasing: true });
        try {
          const info = await this.restore();
          if (done || granted(info, null, null, true)) return;
          busy = false;
          overlay.setState({ purchasing: false, error: 'No active purchases were found for this account.' });
        } catch (e) {
          if (!done) fail(e);
        }
      };

      const overlay = openOverlay(url.toString(), payOrigin, {
        onMessage: (msg) => {
          if (msg.type === 'close') { if (!busy) finish('declined'); }
          else if (busy) return;
          else if (msg.type === 'purchase') void purchase(msg.product_identifier);
          else if (msg.type === 'restore') void restore();
        },
        // The paywall could not be shown: fail open rather than trap the visitor.
        onFail: (reason) => { warn('Paywall did not load (' + reason + '), letting it through.'); finish('error'); },
      }, typeof paywall.close_button === 'boolean' ? paywall.close_button : null);
      this.dismiss = () => finish('declined');
      this.events.track('paywall_open', attribution);
      this.emit('paywallOpen', shown);
    });
  }

  /** Stripe Checkout cannot be framed: the whole tab goes there and comes back to `return_url`. */
  private navigate(url: string): void {
    (window.top || window).location.assign(url);
  }

  /** The current page without our own return parameter, used as the Stripe `return_url`. */
  private returnUrl(): string | null {
    try {
      const u = new URL(location.href);
      if (u.protocol !== 'https:' && u.hostname !== 'localhost') return null;
      u.searchParams.delete(RETURN_PARAM);
      u.hash = '';
      return u.toString();
    } catch { return null; }
  }

  /** Back from Stripe with `?tollwall=success|canceled`: confirm, clean the URL, resume. */
  private async resumeFromReturn(): Promise<void> {
    if (typeof location === 'undefined') return;
    let u: URL;
    try { u = new URL(location.href); } catch { return; }
    const state = u.searchParams.get(RETURN_PARAM);
    if (state !== 'success' && state !== 'canceled') return;
    const pending = this.session.get<Pending>('pending');
    this.session.remove('pending');
    u.searchParams.delete(RETURN_PARAM);
    try { history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch { /* ignore */ }
    const product = pending ? pending.product : null;
    const placement = pending ? pending.placement : null;
    if (state === 'canceled') {
      this.events.track('purchase_cancel', { placement: placement || undefined, product_identifier: product || undefined });
      return;
    }
    const wanted = product && this.config
      ? (this.config.data.products.find((x) => x.identifier === product) || { entitlements: [] as string[] }).entitlements
      : [];
    const hide = showVeil('Confirming purchase');
    try {
      // The store webhook usually lands before the redirect; give it a little time when it has not.
      for (let i = 0; i < 12; i++) {
        let info: CustomerInfo | null = null;
        try { info = await this.getCustomerInfo({ forceRefresh: true }); } catch { /* retry */ }
        const active = this.activeEntitlements();
        if (info && (wanted.length ? wanted.some((e) => active.indexOf(e) >= 0) : active.length > 0)) {
          this.events.track('purchase_complete', { placement: placement || undefined, product_identifier: product || undefined });
          hide();
          this.emit('purchase', { productIdentifier: product, placement, params: pending ? pending.params : {}, store: 'stripe', restored: false, customerInfo: info });
          if (pending && placement && pending.el !== undefined && this.dom) this.dom.resume(placement, pending.el);
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      warn('The purchase is not active yet; CustomerInfo will update when it is.');
    } finally {
      hide();
    }
  }
}
