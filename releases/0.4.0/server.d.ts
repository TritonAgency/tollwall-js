// TollWall server helpers v0.4.0 (@tollwall/js/server): type declarations. https://tollwall.com/docs/webhooks

/** The JSON body TollWall posts to a webhook endpoint. */
export interface WebhookPurchase {
    id: string;
    product_identifier: string | null;
    store: string;
    status: string;
    period_type: string;
    purchased_at: string | null;
    expires_at: string | null;
    will_renew: boolean;
}
export type WebhookEventType = 'initial_purchase' | 'renewal' | 'cancellation' | 'uncancellation' | 'expiration' | 'billing_issue' | 'refund' | 'product_change' | 'non_renewing_purchase' | 'entitlement_granted' | 'entitlement_revoked' | 'transfer' | 'test';
export interface WebhookEvent {
    api_version: string;
    /** `evt_…`, the same value as the `Tollwall-Event-Id` header. Deduplicate on it: delivery is at-least-once. */
    id: string;
    type: WebhookEventType | (string & {});
    environment: 'test' | 'live';
    created_at: string;
    project_id: string;
    app_user_id: string | null;
    aliases: string[];
    product_identifier: string | null;
    entitlements: string[];
    store: string | null;
    purchase: WebhookPurchase | null;
}
export type WebhookErrorCode = 'missing_secret' | 'missing_header' | 'malformed_header' | 'timestamp_out_of_tolerance' | 'signature_mismatch' | 'invalid_body';
/** Thrown by `verifyWebhook`. Answer the request with 400 and do not process it. */
export declare class WebhookVerificationError extends Error {
    readonly code: WebhookErrorCode;
    constructor(code: WebhookErrorCode, message: string);
}
export interface VerifyWebhookOptions {
    /** Maximum age (and clock skew) of the signature timestamp in seconds. Default 300. */
    toleranceSec?: number;
    /** "Now" in milliseconds since the epoch. Default `Date.now()`. For tests. */
    now?: number;
}
/**
 * Verifies a TollWall webhook and returns the parsed event.
 *
 * `rawBody` must be the request body exactly as received (before any JSON parsing), `header` the
 * value of the `Tollwall-Signature` header (`t=<unix>,v1=<hex>`), `secret` the endpoint's signing
 * secret (`whsec_tw_…`). Throws `WebhookVerificationError` when anything is off.
 */
export declare function verifyWebhook<T = WebhookEvent>(rawBody: string | ArrayBuffer | ArrayBufferView, header: string | null | undefined, secret: string, options?: VerifyWebhookOptions): Promise<T>;

