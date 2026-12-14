# Changelog

All notable changes to the TollWall web SDK. Versions follow [semantic versioning](https://semver.org).

## 0.4.0 - 2026-12-14

- **New:** `Tollwall.onEvent(listener)`: every analytics event (`paywall_open`, `purchase_complete`,
  `restore`, …, plus the new client-only `entitlements_changed`) as `{ name, properties }`, for
  sending to your own analytics (TollWall SPEC §8.3). Returns an unsubscribe function.
- **New:** adapters `Tollwall.clarity()` (Microsoft Clarity custom tags + event) and
  `Tollwall.umami()` (`umami.track`); script-tag attributes `data-clarity` and `data-umami`.

## 0.3.0 - 2026-12-14

- **New:** `@tollwall/js/server` (`/v1/server.esm.js`, `/v/0.3.0/server.esm.js`) with
  `verifyWebhook(rawBody, header, secret, { toleranceSec = 300 })`. It verifies the
  `Tollwall-Signature` header with WebCrypto and a constant-time compare, and returns the parsed
  event or throws a `WebhookVerificationError` with a `code`. Runs on Node 20+, Workers, Deno and
  Bun. Types: `WebhookEvent`, `WebhookPurchase`. Tested against the API's shared test vector.
- No changes to the browser SDK apart from the version number.

## 0.2.0 - 2026-12-13

Follows the TollWall API's security review. One breaking change: `management_url`.

- **Removed:** `CustomerInfo.management_url` (the API no longer returns it; the field stays in the
  types as always-undefined and deprecated for this version). Use the new
  `Tollwall.getManageUrl()`, `Tollwall.openManage()` or `data-tollwall-action="manage"`: manage
  links are now minted on demand, short-lived and bound to the browser that opens them.
- **Signed user ids:** `configure({ userSignature })`, `identify(id, attributes, { userSignature })`
  and `data-user-signature` on the script tag. The signature is sent as `X-Tollwall-User-Signature`
  with every request for a named user, and kept in memory only (pass it on every page load). New `UserSignatureError` for `invalid_user_signature` and
  `user_signature_required`; cached entitlements are left alone when it happens. A console warning
  (once) when the project requires signed ids and a named user has none.
- **Events:** the unload flush uses `navigator.sendBeacon` (keepalive `fetch` as the fallback);
  events the API reports as dropped are not retried; `params` over 1 kB are left out.
- **Paywall:** Esc pressed outside the paywall frame closes a paywall that has a close button and
  never one that does not (from the `ready` message, else the config's `close_button`).
- An empty CustomerInfo (served when a project is at its daily cap of new customers) reads as
  "no entitlements".
- Demo: "Manage subscription" button for entitled visitors.

## 0.1.1 - 2026-12-13

- Site only: the landing and demo pages are served with `Cache-Control: no-transform`, so nothing
  in front of the site adds scripts to them. No SDK code changes.

## 0.1.0 - 2026-12-13

First release.

- `Tollwall.configure`, `identify`, `setAttributes`, `register`, `getCustomerInfo`, `hasEntitlement`,
  `restore`, `reset`, `on` / `off`.
- Script-tag build (`/v1/tollwall.js`, global `Tollwall`, self-configuring from `data-api-key`),
  ES module build and type declarations.
- On-device placement evaluation, pinned by the shared TollWall fixtures (72 cases).
- No-code attributes: `data-tollwall-placement`, `data-tollwall-params`, `data-tollwall-show-if`,
  `data-tollwall-hide-if`, `data-tollwall-action="restore"`; `tollwall-ready` and
  `tollwall-entitled-<id>` classes on `<html>`.
- Hosted paywall in a sandboxed full-viewport iframe with an origin- and source-checked message
  bridge, scroll lock and focus containment.
- Stripe Checkout redirect and return handling; "Test purchase" dialog for test keys.
- Config cache with ETag revalidation, CustomerInfo cache (5 minutes), fail-open behavior.
- Batched analytics events, flushed with a keepalive request when the page is hidden.
