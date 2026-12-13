// Wire types (snake_case, exactly as the TollWall SDK API sends them) and public SDK types.

export type Primitive = string | number | boolean | null;
export type Attributes = Record<string, Primitive>;
export type Params = Record<string, unknown>;

export interface Condition { attr: string; op: string; value?: unknown }
export interface Conditions { all?: Condition[]; any?: Condition[] }
export interface Variant { id: string; weight: number; paywall_id: string | null }
export interface Rule {
  id: string;
  paused?: boolean;
  conditions?: Conditions | null;
  skip_if_entitled?: string[];
  variants?: Variant[];
}
export interface Placement { name: string; paused?: boolean; rules?: Rule[] }

export interface Price {
  amount_cents: number; currency: string; interval: string | null; interval_count: number;
  trial_days: number; formatted: string; formatted_period: string;
}
export interface Product {
  identifier: string; name: string; type: 'subscription' | 'one_time'; price: Price;
  entitlements: string[]; stores?: string[];
}
export interface PaywallRef {
  id: string; identifier: string; gated: boolean; url: string;
  /** Whether the paywall page shows its own close control. Absent on older API versions. */
  close_button?: boolean;
}

/** `GET /v1/sdk/config`. */
export interface SdkConfig {
  project: { id: string; name: string };
  environment: 'live' | 'test';
  /** The project refuses non-anonymous user ids that are not signed. */
  signed_user_ids_required?: boolean;
  entitlements: { identifier: string; name: string }[];
  products: Product[];
  offerings: { identifier: string; is_default: boolean; packages: { identifier: string; product_identifier: string }[] }[];
  paywalls: PaywallRef[];
  placements: Placement[];
}

export interface EntitlementInfo {
  active: boolean; product_identifier: string | null; store: string; period_type?: string;
  purchased_at?: string | null; expires_at?: string | null; will_renew?: boolean;
}
export interface PurchaseInfo {
  id: string; product_identifier: string; store: string; status: string; period_type?: string;
  purchased_at?: string | null; expires_at?: string | null; will_renew?: boolean;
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

export interface PaywallEvent { placement: string; paywallId: string; variantId: string | null }
export interface PaywallCloseEvent extends PaywallEvent { outcome: Outcome }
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
export class TollwallError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'TollwallError';
    this.code = code;
    this.status = status;
  }
}

/**
 * The API refused the request because of the user signature: `code` is `invalid_user_signature`
 * (the signature does not match the app user id) or `user_signature_required` (the project, or
 * this action, needs a signed user id).
 */
export class UserSignatureError extends TollwallError {
  constructor(code: string, message: string, status: number) {
    super(code, message, status);
    this.name = 'UserSignatureError';
  }
}
