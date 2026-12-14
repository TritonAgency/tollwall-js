# TollWall web SDK

Paywalls and entitlements for websites and no-code site builders (Webflow, Framer, Softr, Carrd).
Mark what is paid; [TollWall](https://tollwall.com) decides who gets through, shows the paywall,
takes the purchase and remembers what each customer owns.

- One script tag, zero dependencies, about 11 kB gzipped
- Works with plain HTML attributes: no code needed
- Fails open: if TollWall is unreachable your site keeps working
- No cookies, no third-party requests, no `eval`; runs under a strict Content-Security-Policy
- MIT licensed

**Live demo:** <https://js.tollwall.com/demo> · **Docs:** <https://tollwall.com/docs>

![The demo page](docs/screenshots/demo-1440-light.png)

## Quickstart

### Script tag

Paste this before `</body>` (or into your site builder's "custom code" box) with the public key
from your TollWall dashboard:

```html
<script src="https://js.tollwall.com/v1/tollwall.js" data-api-key="tw_pk_live_…" defer></script>
```

The SDK configures itself from the tag. Add `data-user-id="…"` (and `data-user-signature="…"`, see
[Signed user ids](#signed-user-ids)) when your site knows who is signed in; without it each browser
gets an anonymous id (`$tw_anon:<uuid>`, kept in `localStorage`).

Then gate something. Without code:

```html
<a href="/report.pdf" data-tollwall-placement="export">Export</a>
<div data-tollwall-show-if="pro">Thanks for subscribing.</div>
```

Or with code:

```html
<script>
  document.querySelector('#read-more').addEventListener('click', () => {
    Tollwall.register('read_article', { article_index: 3 }, () => showArticle());
  });
</script>
```

### ES module

Import the module build from the CDN:

```js
import Tollwall from 'https://js.tollwall.com/v1/tollwall.esm.js';

Tollwall.configure({ apiKey: 'tw_pk_live_…', appUserId: currentUser?.id });

const { outcome } = await Tollwall.register('read_article', { article_index: 3 }, showArticle);
```

Types are served next to it (`https://js.tollwall.com/v1/tollwall.d.ts`).

With a bundler, from npm (the package `@tollwall/js` is published from CI on each release tag; until
the first publish, use the CDN or [jsDelivr from GitHub](#other-cdns)):

```sh
npm install @tollwall/js
```

```js
import Tollwall from '@tollwall/js';
```

## Verifying webhooks (server side)

`@tollwall/js/server` exports `verifyWebhook` for your **server** (Node 20+, Cloudflare Workers,
Deno, Bun; WebCrypto, constant-time compare, no dependencies). Never load it in a browser: it needs
the endpoint's signing secret.

```js
import { verifyWebhook, WebhookVerificationError } from 'https://js.tollwall.com/v1/server.esm.js';
// or, from npm: import { verifyWebhook } from '@tollwall/js/server';

export default {
  async fetch(request, env) {
    const raw = await request.text(); // the raw body: verify before parsing
    try {
      const event = await verifyWebhook(raw, request.headers.get('Tollwall-Signature'), env.TOLLWALL_WEBHOOK_SECRET);
      // Deduplicate on event.id (same as the Tollwall-Event-Id header): delivery is at-least-once.
      return new Response('ok');
    } catch (e) {
      if (e instanceof WebhookVerificationError) return new Response(e.code, { status: 400 });
      throw e;
    }
  },
};
```

`verifyWebhook(rawBody, header, secret, { toleranceSec = 300 })` takes the body as a string,
`ArrayBuffer` or `Uint8Array`, returns the parsed event and throws `WebhookVerificationError` with
`code` `missing_secret`, `missing_header`, `malformed_header`, `timestamp_out_of_tolerance`,
`signature_mismatch` or `invalid_body`. It is tested against the shared test vector of the TollWall
API (`test/fixtures/webhook-signature.json`). Snippets for other languages:
https://tollwall.com/docs/webhooks.

## How a placement is decided

A *placement* is a named spot where a paywall might show (`read_article`, `export`). Rules for it
live in the TollWall dashboard, so you can change who sees which paywall without touching your site.

`register(placement, params, feature)` loads the rules, evaluates them in the browser and then:

| Outcome | What happened | `feature` runs |
|---|---|---|
| `allowed` | no rule matched, or the customer already has the entitlement | yes |
| `holdout` | the customer is in a holdout group of an experiment | yes |
| `purchased` | the paywall was shown and the customer bought or restored | yes |
| `declined` | the paywall was shown and dismissed | only if the paywall is not "gated" |
| `error` | TollWall or the paywall could not be loaded | yes: the SDK fails open |

Rules can use what you pass in `params` (`params.article_index >= 3`), customer attributes
(`user.plan`), and `device.platform` (`"web"`), `device.locale` and `device.sdk_version`.

## API

Script-tag builds expose the global `Tollwall`; the module build exports the same functions (also
as a default export).

### `Tollwall.configure({ apiKey, appUserId?, userSignature?, attributes?, declarative? })`

Call once, as early as you can (the script tag does it for you when it has `data-api-key`).

- `apiKey`: a public key, `tw_pk_live_…` or `tw_pk_test_…`. Secret keys are rejected.
- `appUserId`: your stable id for the signed-in user. Omit for an anonymous id. Use an id that
  cannot be guessed, or sign it.
- `userSignature`: the signature of `appUserId`, made on your server. See [Signed user ids](#signed-user-ids).
- `attributes`: customer attributes, e.g. `{ plan: 'team' }` (strings, numbers, booleans).
- `declarative`: set `false` to turn off the `data-tollwall-*` attributes.

### `await Tollwall.identify(appUserId, attributes?, { userSignature }?)`

Switches to a known user after sign-in. Purchases made anonymously in this browser move to that
user. The id is remembered until `reset()`; the signature is not stored (see below).

### `await Tollwall.setAttributes({ … })`

Merges customer attributes; `null` deletes a key.

### `await Tollwall.register(placement, params?, feature?)`

See the table above. Resolves `{ outcome, placement, paywallId?, variantId?, error? }` and never
rejects.

### `await Tollwall.getCustomerInfo({ forceRefresh? })`

What the customer owns: `{ app_user_id, entitlements, active_entitlements, purchases, as_of }`.
Cached for 5 minutes; when offline the last known copy is returned.

### `Tollwall.hasEntitlement('pro')`

Synchronous, from the cache. `false` until the first CustomerInfo has loaded on a first visit.

### `await Tollwall.restore()`

Re-reads the store state of this customer's subscriptions and resolves the new CustomerInfo.

### `await Tollwall.openManage()` / `await Tollwall.getManageUrl()`

`openManage()` opens the customer's subscription page (cancel, billing details) in a new tab. Call
it directly inside a click handler: the tab is opened immediately, so popup blockers let it
through, and is pointed at the page a moment later.

`getManageUrl()` resolves a fresh link instead. A link is valid for 10 minutes and works only in
the first browser that opens it, so use it right away; do not store or email it.

Both work for anonymous visitors and for users with a signature. For a named user without one they
reject with a `UserSignatureError` (`code: 'user_signature_required'`).

### `await Tollwall.reset()`

Forgets the user and the caches in this browser and starts over with a new anonymous id. Call it
when your user signs out.

### `Tollwall.on(event, fn)` / `Tollwall.off(event, fn)`

`on` returns an unsubscribe function.

| Event | Payload |
|---|---|
| `customerInfo` | the new CustomerInfo, whenever it changes |
| `paywallOpen` | `{ placement, paywallId, variantId }` |
| `paywallClose` | `{ placement, paywallId, variantId, outcome }` |
| `purchase` | `{ productIdentifier, placement, params, store, restored, customerInfo }` |

Also: `Tollwall.getAppUserId()`, `Tollwall.isConfigured()`, `Tollwall.version`.

## Use your own analytics

`Tollwall.onEvent(listener)` hands you every analytics event the SDK sees, so you can send it to any
tool. It returns an unsubscribe function. A listener that throws is ignored.

```js
Tollwall.onEvent(({ name, properties }) => {
  // name: 'paywall_open', 'purchase_complete', 'entitlements_changed', …
  // properties: { placement, paywall_id, variant_id, rule_id, product_identifier, environment, entitlements }
  myAnalytics.track('tollwall_' + name, properties);
});
```

Names match the server-side events: `placement_registered`, `paywall_open`, `paywall_close`,
`paywall_decline`, `holdout`, `purchase_start`, `purchase_cancel`, `purchase_fail`,
`purchase_complete`, `restore`, and `entitlements_changed` (the customer's active entitlements
changed; not sent for the first load). Properties are flat and never include the user id.
`entitlements` (comma-separated) comes with `entitlements_changed`, `purchase_complete` and `restore`.

Ready-made adapters for tools already on your page (they load nothing themselves):

- **Microsoft Clarity:** `Tollwall.onEvent(Tollwall.clarity())` sets each property as a custom tag
  (`tollwall_placement`, …) and sends the custom event `tollwall_<name>`.
- **Umami:** `Tollwall.onEvent(Tollwall.umami())` calls `umami.track('tollwall_<name>', properties)`.

With the script tag, add `data-clarity` and/or `data-umami` to turn them on. As modules:
`import { onEvent, clarity, umami } from '@tollwall/js'`.

### Errors

Promises reject with a `TollwallError` (`code`, `message`, `status`); `code` is the API's error
code, or `network`, `timeout`, `not_configured`. Signature problems are the subclass
`UserSignatureError`. `register` never rejects: see the outcome table above.

## No-code attributes

| Attribute | On | Effect |
|---|---|---|
| `data-tollwall-placement="export"` | a link, a button, a form | The click (or the form submit) is held, the placement registered, and the original click, navigation or submit goes ahead only when it is allowed. |
| `data-tollwall-params='{"k":1}'` | the same element | JSON object passed as `params`. |
| `data-tollwall-show-if="pro"` | anything | Visible only with the entitlement (sets the `hidden` attribute otherwise). Several ids separated by spaces mean "any of". |
| `data-tollwall-hide-if="pro"` | anything | The opposite. |
| `data-tollwall-action="restore"` | a button or link | Restores purchases on click. |
| `data-tollwall-action="manage"` | a button or link | Opens the customer's subscription page in a new tab. Combine with `data-tollwall-show-if`. |

The gated element gets the class `tollwall-busy` while the decision is pending, and fires a
bubbling `tollwall:result` event with the register result in `event.detail` (the restore button
fires `tollwall:restore` with `{ customerInfo, error }`, the manage button `tollwall:manage` with
`{ error }`). Elements added to the page later are
picked up automatically.

The SDK also sets classes on `<html>`: `tollwall-ready` once it knows what the customer owns, and
`tollwall-entitled-<id>` for each active entitlement. To avoid a flash of the wrong block while the
page loads, add:

```css
html:not(.tollwall-ready) [data-tollwall-show-if],
html:not(.tollwall-ready) [data-tollwall-hide-if] { visibility: hidden; }
```

A link that opens a new tab (`target="_blank"`) may be stopped by the browser's popup blocker when
a paywall was shown in between; prefer same-tab links for gated elements.

## The paywall and checkout

Paywalls are designed in the dashboard and hosted by TollWall. The SDK shows them in a
full-viewport `<iframe>` from `https://pay.tollwall.com`: the page behind is scroll-locked and
inert, focus moves into the paywall, and Esc closes it when the paywall has a close button (and
never when it does not).
Messages from the paywall are accepted only from that origin and that frame.

When the customer picks a plan:

- **Live keys (Stripe):** the tab goes to Stripe Checkout and comes back to the same page with
  `?tollwall=success`. The SDK then confirms the purchase, removes the parameter from the address
  bar and fires `purchase` (with the original `placement` and `params`, so you can resume). A gated
  `data-tollwall-placement` element is clicked again for you. Add your site's URL to the project's
  **allowed return URLs** in the dashboard, otherwise the customer stays on the TollWall result page.
- **Test keys:** see below.

## Signed user ids

A public key is visible to anyone who opens your page. With the key alone, **the user id is the
only credential**: whoever knows a customer's id can read what that customer owns and start a
checkout in their name. So an `appUserId` must be either unguessable or signed.

- Anonymous ids (`$tw_anon:<uuid>`) are unguessable. Nothing to do.
- Never use an email address, a username or a sequential number as `appUserId` unless you sign it.

To sign: your **server** computes `hex(HMAC-SHA256(signing secret, appUserId))` and hands the
result to the page for the signed-in user. The signing secret (`tw_us_…`) comes from the TollWall
dashboard.

```js
// On your server (Node.js). The secret stays here.
import { createHmac } from 'node:crypto';

const userSignature = createHmac('sha256', process.env.TOLLWALL_SIGNING_SECRET)
  .update(user.id, 'utf8')
  .digest('hex');
// Render user.id and userSignature into the page for this signed-in user.
```

```html
<script src="https://js.tollwall.com/v1/tollwall.js" data-api-key="tw_pk_live_…"
        data-user-id="u_123" data-user-signature="5f1d…" defer></script>
```

```js
// or, after sign-in:
await Tollwall.identify('u_123', { plan: 'team' }, { userSignature: '5f1d…' });
```

> **Never put the signing secret in a web page, a script, or anything else a browser downloads.**
> Whoever has it can impersonate every customer. If the signature is computed in the browser, it
> protects nothing.

The SDK sends the signature with every request for that user. It is kept **in memory only**, never
in `localStorage`: supply it on every page load, through the script tag or `configure`. On a page
load without it the SDK still knows the user and uses the entitlements it has cached, but its
requests are unsigned.

When the project has "require signed user ids" turned on, requests for a
named user without a valid signature are refused: promises reject with a `UserSignatureError`
(`invalid_user_signature` or `user_signature_required`), entitlements already cached in the browser
stay as they are, and the SDK logs one console warning when a named user has no signature at all.
Even without that setting, a manage link needs an anonymous id or a signature.

## Test mode

With a `tw_pk_test_…` key nothing is charged. Instead of a checkout the SDK shows a small dialog,
clearly labeled **Test mode**, with "Simulate purchase" and "Cancel". Test subscriptions renew on
a fast clock (a month lasts 5 minutes) and end after 6 renewals, so you can watch the whole
lifecycle. Test and live customers never mix.

| Paywall | Test purchase |
|---|---|
| ![The hosted paywall in the overlay](docs/screenshots/paywall-390-light.png) | ![The test purchase dialog](docs/screenshots/test-dialog-390-light.png) |

More in [`docs/screenshots/`](docs/screenshots): the demo, the paywall overlay and the test dialog
at 1440 px and 390 px, light and dark.

## Content-Security-Policy

The SDK needs exactly these three sources:

```
script-src https://js.tollwall.com; connect-src https://api.tollwall.com; frame-src https://pay.tollwall.com
```

It injects no inline scripts or `style` attributes and never uses `eval`; its own UI is styled with
a constructable stylesheet inside a shadow root, so `style-src` needs nothing for it. The
[demo page](https://js.tollwall.com/demo) runs under this policy.

## Subresource Integrity

`/v1/tollwall.js` always serves the latest 0.x/1.x build and is cached for 5 minutes. To pin a
version, use the immutable copy under `/v/<version>/` with its hash:

```html
<script src="https://js.tollwall.com/v/0.4.0/tollwall.js"
        integrity="sha384-4xzcP1JA07H2bgh3hv/XNSjmUVk6dnldjk7FYlK147s3uIoQFur7TF0orEspGNrw"
        crossorigin="anonymous" data-api-key="tw_pk_live_…" defer></script>
```

| File | `integrity` |
|---|---|
| `/v/0.4.0/tollwall.js` | `sha384-4xzcP1JA07H2bgh3hv/XNSjmUVk6dnldjk7FYlK147s3uIoQFur7TF0orEspGNrw` |
| `/v/0.4.0/tollwall.esm.js` | `sha384-NHdKXNEcLFSl1dJR9d5yzW752QLYmgD5TeS9z99SMlIQ/QIl85go8Ui8bO6pcNnn` |
| `/v/0.4.0/server.esm.js` | `sha384-CdCXwY8sn4k+Zps/W4G3GwA/Hg1Z4F1sXthpy/mDAIxCDYYcGsraivIP8+d3LGJ5` |
| `/v/0.3.0/tollwall.js` | `sha384-0kjPqVI+aNKBTgQgv9VLXwfoy4EUMAr+jbk+p20jaq2Ps3i0O1opqxic5bBOqtgp` |
| `/v/0.3.0/tollwall.esm.js` | `sha384-iKTkJ/Cj7Hl7yGK37Cdv2fFkAym5u7PSfldjSS/sVh+CFDsS2xk6hzPTar/XvqcA` |
| `/v/0.3.0/server.esm.js` | `sha384-zTCUredXFTTk2YqQDXs6fYXqutmPxPMUNAiOXbqoPMkE6yXW+50op6F9r4nM+dbb` |
| `/v/0.2.0/tollwall.js` | `sha384-mwzKg2LR6zsmrNgZ/HjfWXIdSDqL9kTtBPXPt5jpgPGVBVDERwd5V69J5yy09Iq9` |
| `/v/0.2.0/tollwall.esm.js` | `sha384-qaPxt/HMW3iJs56LdDP4EJXofAGciIJ++2vgau2Injy42bcIqoHCr2Tfu8kz2Fcm` |
| `/v/0.1.1/tollwall.js` | `sha384-UUimFn+rKkOLQgH5Fq5zrRah/myuHV3vxWocqYo8XJIRAGJ3wv//4DhxZsrzCVZw` |
| `/v/0.1.1/tollwall.esm.js` | `sha384-AhbGC4ZKF5jqVjrRinTZPBjmhWw+X/Y9q2QTVhvUPUyLN2a0oIbAbBHAPpmRAEML` |
| `/v/0.1.0/tollwall.js` | `sha384-IMcIOfVqDQgLE9YSVnN+NT6Q36rJKwlRWTnn2TQb3PAokCvwGqKvHdFWTZfXBOvO` |
| `/v/0.1.0/tollwall.esm.js` | `sha384-BM+bmnrXeRzuGmDgJ5LbfrTnqOLRTuQaP9VuGO9PqvOWN7c6bJYrlAH/EHeeeXTG` |

### Other CDNs

Every release is also served by the public CDNs, byte for byte the same files (builds are
reproducible), so the hashes above apply to them too. Always pin an exact version there.

| CDN | URL (`<v>` = version, for example `0.4.0`) | Works |
|---|---|---|
| jsDelivr from GitHub | `https://cdn.jsdelivr.net/gh/TritonAgency/tollwall-js@v<v>/releases/<v>/tollwall.js` | today |
| jsDelivr from npm | `https://cdn.jsdelivr.net/npm/@tollwall/js@<v>/dist/tollwall.js` | after the first npm publish |
| unpkg | `https://unpkg.com/@tollwall/js@<v>/dist/tollwall.js` | after the first npm publish |

Replace `tollwall.js` with `tollwall.esm.js` for the module build. With a CDN, allow its host in
`script-src` instead of `js.tollwall.com` (`https://cdn.jsdelivr.net` or `https://unpkg.com`); the
`connect-src` and `frame-src` lines stay the same.

## What is stored in the browser

`localStorage`, under keys starting with `tollwall:`: the anonymous or identified user id, the
customer attributes you set, the cached SDK config (revalidated with its ETag) and the cached
CustomerInfo. The user signature is never stored. `sessionStorage` briefly holds what was being bought during a Stripe redirect.
No cookies.

The SDK reports paywall analytics (placement registered, paywall opened, purchase started…) to
the TollWall API in small batches; when the page is hidden the last batch goes out with
`navigator.sendBeacon`. Nothing is sent anywhere else.

Entitlement checks in a browser are a convenience, not a security boundary: protect
valuable content on your server with the TollWall server API.

## Browser support

Current Chrome, Edge, Firefox and Safari (desktop and mobile). The SDK needs `fetch`, WebCrypto
and shadow DOM; under a strict CSP it also needs constructable stylesheets (Safari 16.4+).

## Development

```sh
npm install
npm run check        # typecheck, unit tests, build, size limit, release check
npm run build && node scripts/serve.mjs    # http://localhost:8788/demo
node e2e/live.cjs    # end-to-end against the live demo (needs Playwright + Chromium)
```

The hosted copy at js.tollwall.com is deployed from tagged releases.

Pushing a `v*` tag also publishes `@tollwall/js` to npm (`.github/workflows/publish.yml`, with a
provenance statement) after `npm run check`, which proves `dist/` equals `releases/<version>/`. It
uses npm trusted publishing (OIDC) when this repo and `publish.yml` are the package's trusted
publisher on npmjs.com, and otherwise the repo secret `NPM_TOKEN`. A version already on npm is
skipped; the workflow can be run by hand for an existing tag. The npm package keeps the source maps,
like `releases/`.

The placement evaluator is pinned by fixtures shared across all TollWall SDKs
(`test/fixtures/placements.json`). See [CLAUDE.md](CLAUDE.md) for the layout and the release steps.

## License

[MIT](LICENSE). The demo site bundles the Bricolage Grotesque and Inter fonts under the SIL Open
Font License (`site/fonts/`).
