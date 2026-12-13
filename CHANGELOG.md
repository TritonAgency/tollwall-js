# Changelog

All notable changes to the TollWall web SDK. Versions follow [semantic versioning](https://semver.org).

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
