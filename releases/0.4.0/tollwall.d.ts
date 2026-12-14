// TollWall web SDK v0.4.0: type declarations. https://tollwall.com/docs

export type Primitive = string | number | boolean | null;
export type Attributes = Record<string, Primitive>;
export type Params = Record<string, unknown>;
export interface Condition {
    attr: string;
    op: string;
    value?: unknown;
}
export interface Conditions {
    all?: Condition[];
    any?: Condition[];
}
export interface Variant {
    id: string;
    weight: number;
    paywall_id: string | null;
}
export interface Rule {
    id: string;
    paused?: boolean;
    conditions?: Conditions | null;
    skip_if_entitled?: string[];
    variants?: Variant[];
}
export interface Placement {
    name: string;
    paused?: boolean;
    rules?: Rule[];
}
export interface Price {
    amount_cents: number;
    currency: string;
    interval: string | null;
    interval_count: number;
    trial_days: number;
    formatted: string;
    formatted_period: string;
}
export interface Product {
    identifier: string;
    name: string;
    type: 'subscription' | 'one_time';
    price: Price;
    entitlements: string[];
    stores?: string[];
}
export interface PaywallRef {
    id: string;
    identifier: string;
    gated: boolean;
    url: string;
    /** Whether the paywall page shows its own close control. Absent on older API versions. */
    close_button?: boolean;
}
/** `GET /v1/sdk/config`. */
export interface SdkConfig {
    project: {
        id: string;
        name: string;
    };
    environment: 'live' | 'test';
    /** The project refuses non-anonymous user ids that are not signed. */
    signed_user_ids_required?: boolean;
    entitlements: {
        identifier: string;
        name: string;
    }[];
    products: Product[];
    offerings: {
        identifier: string;
        is_default: boolean;
        packages: {
            identifier: string;
            product_identifier: string;
        }[];
    }[];
    paywalls: PaywallRef[];
    placements: Placement[];
}
export interface EntitlementInfo {
    active: boolean;
    product_identifier: string | null;
    store: string;
    period_type?: string;
    purchased_at?: string | null;
    expires_at?: string | null;
    will_renew?: boolean;
}
export interface PurchaseInfo {
    id: string;
    product_identifier: string;
    store: string;
    status: string;
    period_type?: string;
    purchased_at?: string | null;
    expires_at?: string | null;
    will_renew?: boolean;
}
export interface CustomerInfo {
    app_user_id: string;
    environment: 'live' | 'test';
    entitlements: Record<string, EntitlementInfo>;
    active_entitlements: string[];
    purchases: PurchaseInfo[];
    as_of: string;
    /** @deprecated Removed from the API. Always undefined: use `Tollwall.getManageUrl()` or `Tollwall.openManage()`. */
    management_url?: undefined;
}
export interface ConfigureOptions {
    /** Public SDK key: `tw_pk_live_…` or `tw_pk_test_…`. */
    apiKey: string;
    /** Your own stable user id. Omit for an anonymous `$tw_anon:<uuid>` id kept in localStorage. */
    appUserId?: string;
    /**
     * Signature of `appUserId`, computed on YOUR SERVER: hex HMAC-SHA256 of the id with the project's
     * signing secret. Never compute it in the browser. Kept in memory only: pass it on every page load.
     */
    userSignature?: string;
    /** Customer attributes, available to placement rules as `user.<key>`. */
    attributes?: Attributes;
    /** Wire up the `data-tollwall-*` attributes. Default `true`. */
    declarative?: boolean;
    /** API origin. Default `https://api.tollwall.com`. */
    apiOrigin?: string;
    /** Hosted paywall origin. Default `https://pay.tollwall.com`. */
    payOrigin?: string;
}
export type Outcome = 'allowed' | 'purchased' | 'declined' | 'holdout' | 'error';
export interface RegisterResult {
    outcome: Outcome;
    placement: string;
    /** Set when a paywall was shown. */
    paywallId?: string;
    variantId?: string;
    /** Set when `outcome` is `error`. The feature still ran: the SDK fails open. */
    error?: Error;
}
export interface PaywallEvent {
    placement: string;
    paywallId: string;
    variantId: string | null;
}
export interface PaywallCloseEvent extends PaywallEvent {
    outcome: Outcome;
}
export interface PurchaseEvent {
    productIdentifier: string | null;
    placement: string | null;
    params: Params;
    store: string | null;
    /** `true` when the entitlement came from `restore`. */
    restored: boolean;
    customerInfo: CustomerInfo;
}
export interface EventMap {
    customerInfo: CustomerInfo;
    paywallOpen: PaywallEvent;
    paywallClose: PaywallCloseEvent;
    purchase: PurchaseEvent;
}
export type EventName = keyof EventMap;
export interface IdentifyOptions {
    /** Signature of the app user id, computed on your server. See `ConfigureOptions.userSignature`. */
    userSignature?: string;
}
/** An API or SDK failure. `code` is the API error code, or `network`, `timeout`, `not_configured`. */
export declare class TollwallError extends Error {
    code: string;
    status: number;
    constructor(code: string, message: string, status?: number);
}
/**
 * The API refused the request because of the user signature: `code` is `invalid_user_signature`
 * (the signature does not match the app user id) or `user_signature_required` (the project, or
 * this action, needs a signed user id).
 */
export declare class UserSignatureError extends TollwallError {
    constructor(code: string, message: string, status: number);
}

/** The analytics events the SDK reports to `onEvent` listeners (the same names as server-side). */
export type AnalyticsEventName = 'placement_registered' | 'paywall_open' | 'paywall_close' | 'paywall_decline' | 'holdout' | 'purchase_start' | 'purchase_cancel' | 'purchase_fail' | 'purchase_complete' | 'restore' | 'entitlements_changed';
/** Flat properties; keys are absent when unknown. No user id or personal data. */
export interface AnalyticsProperties {
    placement?: string;
    paywall_id?: string;
    variant_id?: string;
    rule_id?: string;
    product_identifier?: string;
    environment?: 'test' | 'live';
    /** Comma-separated active entitlement ids (entitlements_changed, purchase_complete, restore). */
    entitlements?: string;
}
export interface AnalyticsEvent {
    name: AnalyticsEventName;
    properties: AnalyticsProperties;
}
export type AnalyticsListener = (event: AnalyticsEvent) => void;
/** The name an adapter sends to the tool: `tollwall_paywall_open`. */
export declare const toolEventName: (name: string) => string;
/**
 * Microsoft Clarity: each property as a custom tag `tollwall_<key>`, then a custom event
 * `tollwall_<name>`. Does nothing when Clarity is not on the page.
 */
export declare function clarity(): AnalyticsListener;
/** Umami: `umami.track('tollwall_<name>', properties)`. Does nothing when the Umami script is not on the page. */
export declare function umami(): AnalyticsListener;

export interface EvaluationInput {
    /** The placement from the SDK config, or null when it is not configured. */
    placement: Placement | null | undefined;
    /** The customer's active entitlement identifiers. */
    active_entitlements: string[];
    params?: Record<string, unknown>;
    user?: Record<string, unknown>;
    device?: Record<string, unknown>;
    app_user_id: string;
}
export interface Evaluation {
    outcome: 'allow' | 'holdout' | 'paywall';
    rule_id: string | null;
    variant_id: string | null;
    paywall_id: string | null;
}
/** Dotted path into { params, user, device }. undefined and null both mean "missing". */
export declare function resolveAttr(scope: Record<string, unknown>, path: string): unknown;
export declare function matchCondition(cond: Condition, scope: Record<string, unknown>): boolean;
export declare function matchConditions(conditions: Conditions | null | undefined, scope: Record<string, unknown>): boolean;
/** First 4 bytes of SHA-256("<app_user_id>:<rule_id>") as a big-endian uint32, mod 100. */
export declare function bucketFor(appUserId: string, ruleId: string): Promise<number>;
export declare function evaluatePlacement(input: EvaluationInput): Promise<Evaluation>;

export declare const CONFIG_FRESH_MS: number;
export declare const INFO_FRESH_MS: number;
type Listener<K extends EventName> = (payload: EventMap[K]) => void;
export declare class TollwallClient {
    readonly version: string;
    private opts;
    private api;
    private local;
    private session;
    private events;
    private dom;
    private userId;
    private signature;
    private warnedUnsigned;
    private attrs;
    private config;
    private info;
    private infoFlight;
    private configFlight;
    private expiryTimer;
    private presenting;
    private listeners;
    private analytics;
    private unbind;
    private dismiss;
    /** True once `configure` has run. */
    get isConfigured(): boolean;
    /** The current app user id (`$tw_anon:<uuid>` for anonymous visitors). */
    get appUserId(): string;
    configure(options: ConfigureOptions): void;
    /** Switches to a known user. Purchases made anonymously in this browser move to that user. */
    identify(appUserId: string, attributes?: Attributes, options?: IdentifyOptions): Promise<CustomerInfo>;
    /** Merges customer attributes (`null` deletes a key). Rules read them as `user.<key>`. */
    setAttributes(attributes: Attributes): Promise<CustomerInfo>;
    /** CustomerInfo, from cache when it is under 5 minutes old. Falls back to a stale copy when offline. */
    getCustomerInfo(options?: {
        forceRefresh?: boolean;
    }): Promise<CustomerInfo>;
    /** Synchronous, from the cached CustomerInfo. False until the first CustomerInfo has loaded. */
    hasEntitlement(identifier: string): boolean;
    /**
     * A fresh link to this customer's subscription page. Valid for 10 minutes and bound to the
     * first browser that opens it, so open it right away. Rejects with `UserSignatureError`
     * (`user_signature_required`) for a named user without a signature.
     */
    getManageUrl(): Promise<string>;
    /**
     * Opens the subscription page in a new tab. Call it directly from a click handler: the tab is
     * opened right away (so popup blockers allow it) and pointed at the page once the link exists.
     */
    openManage(): Promise<void>;
    /** Re-reads store state for this customer's known subscriptions. */
    restore(): Promise<CustomerInfo>;
    /**
     * Forgets this browser's user and caches and starts over with a new anonymous id.
     * Call it on sign-out.
     */
    reset(): Promise<CustomerInfo>;
    /**
     * Registers a placement. Runs `feature` when the customer may pass: no paywall applies, they are
     * in a holdout, they purchased or restored, they dismissed a paywall that is not gated, or
     * TollWall could not be reached (the SDK fails open).
     */
    register(placement: string, params?: Params | (() => unknown), feature?: () => unknown): Promise<RegisterResult>;
    on<K extends EventName>(event: K, fn: Listener<K>): () => void;
    off<K extends EventName>(event: K, fn: Listener<K>): void;
    /**
     * Bring-your-own analytics (SPEC §8.3): `listener({ name, properties })` for every analytics event
     * (paywall_open, purchase_complete, entitlements_changed, …). Returns the unsubscribe function.
     */
    onEvent(listener: AnalyticsListener): () => void;
    private report;
    /** Removes every listener, timer and piece of UI this client added. The caches stay. */
    destroy(): void;
    private need;
    private emit;
    private teardown;
    private loadUserCache;
    /** Anonymous ids are unguessable and never signed. */
    private currentSignature;
    private device;
    /** Active entitlements from the cache, minus any whose period has run out since it was read. */
    private activeEntitlements;
    private infoStale;
    private refreshInfo;
    private identifyRequest;
    /** Stores a CustomerInfo unless the user changed while it was in flight. */
    private setInfo;
    private markReady;
    private applyInfo;
    /** The SDK config: memory or localStorage copy while fresh, otherwise revalidated with its ETag. */
    private getConfig;
    private present;
    /** Stripe Checkout cannot be framed: the whole tab goes there and comes back to `return_url`. */
    private navigate;
    /** The current page without our own return parameter, used as the Stripe `return_url`. */
    private returnUrl;
    /** Back from Stripe with `?tollwall=success|canceled`: confirm, clean the URL, resume. */
    private resumeFromReturn;
}

/** The SDK version, e.g. `0.1.0`. */
export declare const version: string;
/** Sets the SDK up. Call once, as early as possible. */
export declare function configure(options: ConfigureOptions): void;
/** Switches to a known user; purchases made anonymously in this browser move to that user. */
export declare function identify(appUserId: string, attributes?: Attributes, options?: IdentifyOptions): Promise<CustomerInfo>;
/** Merges customer attributes (`null` deletes a key). Placement rules read them as `user.<key>`. */
export declare function setAttributes(attributes: Attributes): Promise<CustomerInfo>;
/**
 * Registers a placement and runs `feature` when the customer may pass.
 * Resolves `{ outcome: 'allowed' | 'purchased' | 'declined' | 'holdout' | 'error' }`.
 */
export declare function register(placement: string, params?: Params | (() => unknown), feature?: () => unknown): Promise<RegisterResult>;
/** CustomerInfo, cached for 5 minutes. */
export declare function getCustomerInfo(options?: {
    forceRefresh?: boolean;
}): Promise<CustomerInfo>;
/** Synchronous entitlement check from the cached CustomerInfo. */
export declare function hasEntitlement(identifier: string): boolean;
/** Re-reads store state for this customer's known subscriptions. */
export declare function restore(): Promise<CustomerInfo>;
/** A fresh, short-lived link to this customer's subscription page. Open it right away. */
export declare function getManageUrl(): Promise<string>;
/** Opens the subscription page in a new tab. Call it directly from a click handler. */
export declare function openManage(): Promise<void>;
/** Forgets this browser's user and starts over with a new anonymous id (call on sign-out). */
export declare function reset(): Promise<CustomerInfo>;
/** Subscribes to an SDK event. Returns the unsubscribe function. */
export declare function on<K extends EventName>(event: K, fn: (payload: EventMap[K]) => void): () => void;
/** Removes a listener added with `on`. */
export declare function off<K extends EventName>(event: K, fn: (payload: EventMap[K]) => void): void;
/**
 * Bring-your-own analytics: `listener({ name, properties })` for every analytics event (paywall_open,
 * purchase_complete, entitlements_changed, …). Returns the unsubscribe function. Ready-made listeners:
 * `onEvent(clarity())`, `onEvent(umami())`.
 */
export declare function onEvent(listener: AnalyticsListener): () => void;
/** The current app user id (`$tw_anon:<uuid>` for anonymous visitors); empty before `configure`. */
export declare function getAppUserId(): string;
/** True once `configure` has run. */
export declare function isConfigured(): boolean;
declare const Tollwall: {
    version: string;
    configure: typeof configure;
    identify: typeof identify;
    setAttributes: typeof setAttributes;
    register: typeof register;
    getCustomerInfo: typeof getCustomerInfo;
    hasEntitlement: typeof hasEntitlement;
    restore: typeof restore;
    getManageUrl: typeof getManageUrl;
    openManage: typeof openManage;
    reset: typeof reset;
    on: typeof on;
    off: typeof off;
    onEvent: typeof onEvent;
    clarity: typeof clarity;
    umami: typeof umami;
    getAppUserId: typeof getAppUserId;
    isConfigured: typeof isConfigured;
};
export default Tollwall;

export as namespace Tollwall;

