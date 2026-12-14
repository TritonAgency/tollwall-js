// @tollwall/js: the TollWall web SDK. One client per page.
import { VERSION } from './api';
import { TollwallClient } from './core';
import { clarity, umami, type AnalyticsListener } from './analytics';
import type { Attributes, ConfigureOptions, CustomerInfo, EventMap, EventName, IdentifyOptions, Params, RegisterResult } from './types';

export * from './types';
export { evaluatePlacement, bucketFor, type Evaluation, type EvaluationInput } from './evaluate';
export { TollwallClient } from './core';
export { clarity, umami, toolEventName, type AnalyticsEvent, type AnalyticsEventName, type AnalyticsListener, type AnalyticsProperties } from './analytics';

const client = new TollwallClient();

/** The SDK version, e.g. `0.1.0`. */
export const version: string = VERSION;

/** Sets the SDK up. Call once, as early as possible. */
export function configure(options: ConfigureOptions): void { client.configure(options); }

/** Switches to a known user; purchases made anonymously in this browser move to that user. */
export function identify(appUserId: string, attributes?: Attributes, options?: IdentifyOptions): Promise<CustomerInfo> { return client.identify(appUserId, attributes, options); }

/** Merges customer attributes (`null` deletes a key). Placement rules read them as `user.<key>`. */
export function setAttributes(attributes: Attributes): Promise<CustomerInfo> { return client.setAttributes(attributes); }

/**
 * Registers a placement and runs `feature` when the customer may pass.
 * Resolves `{ outcome: 'allowed' | 'purchased' | 'declined' | 'holdout' | 'error' }`.
 */
export function register(placement: string, params?: Params | (() => unknown), feature?: () => unknown): Promise<RegisterResult> {
  return client.register(placement, params, feature);
}

/** CustomerInfo, cached for 5 minutes. */
export function getCustomerInfo(options?: { forceRefresh?: boolean }): Promise<CustomerInfo> { return client.getCustomerInfo(options); }

/** Synchronous entitlement check from the cached CustomerInfo. */
export function hasEntitlement(identifier: string): boolean { return client.hasEntitlement(identifier); }

/** Re-reads store state for this customer's known subscriptions. */
export function restore(): Promise<CustomerInfo> { return client.restore(); }

/** A fresh, short-lived link to this customer's subscription page. Open it right away. */
export function getManageUrl(): Promise<string> { return client.getManageUrl(); }

/** Opens the subscription page in a new tab. Call it directly from a click handler. */
export function openManage(): Promise<void> { return client.openManage(); }

/** Forgets this browser's user and starts over with a new anonymous id (call on sign-out). */
export function reset(): Promise<CustomerInfo> { return client.reset(); }

/** Subscribes to an SDK event. Returns the unsubscribe function. */
export function on<K extends EventName>(event: K, fn: (payload: EventMap[K]) => void): () => void { return client.on(event, fn); }

/** Removes a listener added with `on`. */
export function off<K extends EventName>(event: K, fn: (payload: EventMap[K]) => void): void { client.off(event, fn); }

/**
 * Bring-your-own analytics: `listener({ name, properties })` for every analytics event (paywall_open,
 * purchase_complete, entitlements_changed, …). Returns the unsubscribe function. Ready-made listeners:
 * `onEvent(clarity())`, `onEvent(umami())`.
 */
export function onEvent(listener: AnalyticsListener): () => void { return client.onEvent(listener); }

/** The current app user id (`$tw_anon:<uuid>` for anonymous visitors); empty before `configure`. */
export function getAppUserId(): string { return client.appUserId; }

/** True once `configure` has run. */
export function isConfigured(): boolean { return client.isConfigured; }

const Tollwall = {
  version, configure, identify, setAttributes, register, getCustomerInfo, hasEntitlement, restore, getManageUrl, openManage, reset, on, off,
  onEvent, clarity, umami, getAppUserId, isConfigured,
};
export default Tollwall;
