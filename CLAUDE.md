# tollwall-js: notes for agents

The TollWall web SDK, served from `https://js.tollwall.com`. Public repo, MIT. The wire contract
(SDK API, placement evaluation, the hosted-paywall message bridge) is defined by the TollWall API;
this repo implements the client side and must not drift from it.

## Layout

- `src/evaluate.ts`: placement evaluation. Pure, async only because of SHA-256. Must pass
  `test/fixtures/placements.json` unchanged (shared by every TollWall SDK; see `test/fixtures/SOURCE.md`).
- `src/core.ts`: `TollwallClient`: identity, config and CustomerInfo caches, `register`, the
  purchase flows, the Stripe return handling.
- `src/ui.ts`: the only UI: paywall overlay iframe, loading veil, test-purchase dialog. One shadow
  root, constructable stylesheet (no `<style>`, no `style` attributes: the SDK must run under a
  strict CSP). Brand tokens: cream / ink / tangerine / mint, mono uppercase labels, light + dark.
- `src/messages.ts`: validation of paywall -> host messages (origin AND source window).
- `src/dom.ts`: the `data-tollwall-*` attributes.
- `src/api.ts`, `src/events.ts`, `src/storage.ts`: fetch client, batched analytics, safe storage.
- `src/index.ts`: module entry (named exports + default). `src/global.ts`: script-tag entry
  (sets `window.Tollwall`, auto-configures from `data-api-key`).
- `site/`: static files of js.tollwall.com (landing, `/demo`, `_headers`, fonts).
- `scripts/build.mjs`: esbuild -> `dist/`, then assembles `.site/` (the complete js.tollwall.com site:
  latest build at `/v1/`, every release at `/v/<semver>/`, landing, demo, `_headers`).
- `releases/<semver>/`: committed, immutable release builds, served from `/v/<semver>/`.
- `e2e/live.cjs`: Playwright flow against the live demo. Run by hand; not part of CI.

## Rules

- Zero runtime dependencies. Dev dependencies stay lean (typescript, esbuild, vitest, happy-dom).
- `dist/tollwall.js` stays under 12 kB gzipped (`npm run size`).
- Fail open: no SDK failure may block the host page. `register` never rejects.
- No cookies, no third-party requests, no `eval`, no inline styles or scripts.
- Only public keys (`tw_pk_…`) appear anywhere. No secrets, internal hostnames or personal data in
  code, commits, docs, screenshots or CI logs.
- US English. No AI attribution in commits or PRs. Never push to `main`: branch, PR, squash merge.

## Commands

```sh
npm run check          # typecheck + tests + build + size + release check (what CI runs)
node scripts/serve.mjs # preview .site/ at http://localhost:8788 after a build
```

## Releasing

A published version never changes (SRI hashes in the README depend on it). For any change to `src/`
or `site/` (the hosted copy only ever serves a tagged release):

1. Bump `version` in `package.json`, add a `CHANGELOG.md` entry.
2. `npm run build && npm run release` (writes `releases/<version>/` and prints the SRI hashes).
3. Update the SRI table and the pinned snippet in `README.md`.
4. PR, squash merge, then tag `v<version>` on `main`. Never move a tag. The tag also publishes
   `@tollwall/js` to npm (`.github/workflows/publish.yml`).

This repo does not deploy and holds no deploy credentials. The hosted copy at js.tollwall.com is
deployed from tagged releases.

`npm run release:check` (in CI) fails when `releases/<version>/` differs from the build or the
README lacks the hashes. Builds are reproducible because esbuild and TypeScript are pinned by
`package-lock.json`.
