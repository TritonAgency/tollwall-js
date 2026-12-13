# TollWall web SDK

Paywalls and entitlements for websites and no-code site builders (Webflow, Framer, Softr, Carrd).
Mark what is paid; [TollWall](https://tollwall.com) decides who gets through, shows the paywall,
takes the purchase and remembers what each customer owns.

- One script tag, zero dependencies, about 10.5 kB gzipped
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

The SDK configures itself from the tag. Add `data-user-id="…"` when your site knows who is signed
in; without it each browser gets an anonymous id (`$tw_anon:<uuid>`, kept in `localStorage`).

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

The package is not on npm yet. Import the module build from the CDN:

```js
import Tollwall from 'https://js.tollwall.com/v1/tollwall.esm.js';

Tollwall.configure({ apiKey: 'tw_pk_live_…', appUserId: currentUser?.id });

const { outcome } = await Tollwall.register('read_article', { article_index: 3 }, showArticle);
```

Types are served next to it (`https://js.tollwall.com/v1/tollwall.d.ts`). Once published it will
be `import Tollwall from '@tollwall/js'`, with the same API.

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

### `Tollwall.configure({ apiKey, appUserId?, attributes?, declarative? })`

Call once, as early as you can (the script tag does it for you when it has `data-api-key`).

- `apiKey`: a public key, `tw_pk_live_…` or `tw_pk_test_…`. Secret keys are rejected.
- `appUserId`: your stable id for the signed-in user. Omit for an anonymous id.
- `attributes`: customer attributes, e.g. `{ plan: 'team' }` (strings, numbers, booleans).
- `declarative`: set `false` to turn off the `data-tollwall-*` attributes.

### `await Tollwall.identify(appUserId, attributes?)`

Switches to a known user after sign-in. Purchases made anonymously in this browser move to that
user. The id is remembered until `reset()`.

### `await Tollwall.setAttributes({ … })`

Merges customer attributes; `null` deletes a key.

### `await Tollwall.register(placement, params?, feature?)`

See the table above. Resolves `{ outcome, placement, paywallId?, variantId?, error? }` and never
rejects.

### `await Tollwall.getCustomerInfo({ forceRefresh? })`

What the customer owns: `{ app_user_id, entitlements, active_entitlements, purchases,
management_url, … }`. Cached for 5 minutes; when offline the last known copy is returned.
`management_url` is a page where the customer can cancel.

### `Tollwall.hasEntitlement('pro')`

Synchronous, from the cache. `false` until the first CustomerInfo has loaded on a first visit.

### `await Tollwall.restore()`

Re-reads the store state of this customer's subscriptions and resolves the new CustomerInfo.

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

## No-code attributes

| Attribute | On | Effect |
|---|---|---|
| `data-tollwall-placement="export"` | a link, a button, a form | The click (or the form submit) is held, the placement registered, and the original click, navigation or submit goes ahead only when it is allowed. |
| `data-tollwall-params='{"k":1}'` | the same element | JSON object passed as `params`. |
| `data-tollwall-show-if="pro"` | anything | Visible only with the entitlement (sets the `hidden` attribute otherwise). Several ids separated by spaces mean "any of". |
| `data-tollwall-hide-if="pro"` | anything | The opposite. |
| `data-tollwall-action="restore"` | a button or link | Restores purchases on click. |

The gated element gets the class `tollwall-busy` while the decision is pending, and fires a
bubbling `tollwall:result` event with the register result in `event.detail` (the restore button
fires `tollwall:restore` with `{ customerInfo, error }`). Elements added to the page later are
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
inert, focus moves into the paywall, and Esc closes it when the paywall has a close button.
Messages from the paywall are accepted only from that origin and that frame.

When the customer picks a plan:

- **Live keys (Stripe):** the tab goes to Stripe Checkout and comes back to the same page with
  `?tollwall=success`. The SDK then confirms the purchase, removes the parameter from the address
  bar and fires `purchase` (with the original `placement` and `params`, so you can resume). A gated
  `data-tollwall-placement` element is clicked again for you. Add your site's URL to the project's
  **allowed return URLs** in the dashboard, otherwise the customer stays on the TollWall result page.
- **Test keys:** see below.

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
<script src="https://js.tollwall.com/v/0.1.1/tollwall.js"
        integrity="sha384-UUimFn+rKkOLQgH5Fq5zrRah/myuHV3vxWocqYo8XJIRAGJ3wv//4DhxZsrzCVZw"
        crossorigin="anonymous" data-api-key="tw_pk_live_…" defer></script>
```

| File | `integrity` |
|---|---|
| `/v/0.1.1/tollwall.js` | `sha384-UUimFn+rKkOLQgH5Fq5zrRah/myuHV3vxWocqYo8XJIRAGJ3wv//4DhxZsrzCVZw` |
| `/v/0.1.1/tollwall.esm.js` | `sha384-AhbGC4ZKF5jqVjrRinTZPBjmhWw+X/Y9q2QTVhvUPUyLN2a0oIbAbBHAPpmRAEML` |
| `/v/0.1.0/tollwall.js` | `sha384-IMcIOfVqDQgLE9YSVnN+NT6Q36rJKwlRWTnn2TQb3PAokCvwGqKvHdFWTZfXBOvO` |
| `/v/0.1.0/tollwall.esm.js` | `sha384-BM+bmnrXeRzuGmDgJ5LbfrTnqOLRTuQaP9VuGO9PqvOWN7c6bJYrlAH/EHeeeXTG` |

## What is stored in the browser

`localStorage`, under keys starting with `tollwall:`: the anonymous or identified user id, the
customer attributes you set, the cached SDK config (revalidated with its ETag) and the cached
CustomerInfo. `sessionStorage` briefly holds what was being bought during a Stripe redirect.
No cookies. Entitlement checks in a browser are a convenience, not a security boundary: protect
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

The placement evaluator is pinned by fixtures shared across all TollWall SDKs
(`test/fixtures/placements.json`). See [CLAUDE.md](CLAUDE.md) for the layout and the release steps.

## License

[MIT](LICENSE). The demo site bundles the Bricolage Grotesque and Inter fonts under the SIL Open
Font License (`site/fonts/`).
