// End-to-end check of the demo page against the LIVE TollWall API and hosted paywall.
// Run by hand after a deploy (needs Playwright with Chromium available to Node):
//
//   node e2e/live.cjs                         # https://js.tollwall.com
//   BASE_URL=http://localhost:8788 node e2e/live.cjs
//   SHOTS=docs/screenshots node e2e/live.cjs  # also write the README screenshots
//
// HOST_RULES passes Chromium --host-resolver-rules (e.g. "MAP js.tollwall.com 203.0.113.7").
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = (process.env.BASE_URL || 'https://js.tollwall.com').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const HOST_RULES = process.env.HOST_RULES || '';
const LOCAL = new URL(BASE).hostname === 'localhost';
const ALLOWED_HOSTS = [new URL(BASE).host, 'api.tollwall.com', 'pay.tollwall.com'];

let step = 0;
const ok = (msg) => console.log(`  ok ${String(++step).padStart(2)}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error('FAILED: ' + msg); ok(msg); }

const overlay = '[data-tollwall-ui]';
const paywall = (page) => page.frameLocator(`${overlay} iframe`);
const entitled = (page) => page.evaluate(() => window.Tollwall.hasEntitlement('pro'));
const ready = (page) => page.waitForSelector('html.tollwall-ready', { timeout: 20000 });

async function openPaywall(page, index) {
  await page.click(`#articles [data-index="${index}"]`);
  await page.waitForSelector(`${overlay} iframe.on`, { timeout: 20000 });
  await paywall(page).locator('#tw-cta').waitFor({ state: 'visible', timeout: 20000 });
}

async function flow(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const problems = [];
  const hosts = new Set();
  // The hosted paywall is served through Cloudflare, which may inject its analytics beacon there;
  // that request belongs to the paywall frame, not to the SDK or this page.
  // A local preview is not an allowed return URL of the demo project: the API answers the first
  // checkout call with 400 invalid_return_url and the SDK retries without one.
  const expected = (m) => /cloudflareinsights/.test(m.location().url || '') || (LOCAL && /\/v1\/sdk\/checkout$/.test(m.location().url || ''));
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m)) problems.push(`${m.text()} (${m.location().url})`); });
  page.on('pageerror', (e) => problems.push(String(e)));
  // Requests made by the page and the SDK. What the hosted paywall loads inside its own frame is
  // that page's business and is reported separately.
  const frameHosts = new Set();
  page.on('request', (r) => {
    try { (r.frame() === page.mainFrame() ? hosts : frameHosts).add(new URL(r.url()).host); } catch { /* data: URL or a detached frame */ }
  });

  console.log(`Flow against ${BASE}/demo`);
  await page.goto(`${BASE}/demo`, { waitUntil: 'load' });
  await ready(page);
  await page.waitForFunction(() => document.getElementById('readout-user').textContent.startsWith('$tw_anon:'));
  const firstUser = await page.textContent('#readout-user');
  assert(firstUser.startsWith('$tw_anon:'), 'fresh visitor gets an anonymous id');
  assert(!(await entitled(page)), 'fresh visitor is not entitled');
  assert(await page.isVisible('#state-free') && !(await page.isVisible('#state-pro')), 'hide-if block shown, show-if block hidden');

  await page.click('#articles [data-index="1"]');
  await page.waitForSelector('#reader[data-open-index="1"]');
  assert(!(await page.$(overlay)), 'article 1 opens with no paywall');

  await openPaywall(page, 3);
  assert(true, 'article 3: paywall iframe appears');
  const frameEl = await page.$(`${overlay} iframe`);
  const src = new URL(await frameEl.getAttribute('src'));
  assert(src.origin === 'https://pay.tollwall.com' && src.searchParams.get('embed') === 'iframe', 'iframe is the hosted paywall with embed=iframe');
  assert((await frameEl.getAttribute('sandbox')) === 'allow-scripts allow-same-origin', 'iframe is sandboxed');
  assert(await paywall(page).locator('text=Unlock the full article').first().isVisible(), 'paywall shows the demo headline');
  assert(await page.evaluate(() => document.documentElement.style.overflow === 'hidden' && document.querySelector('.sheet').inert === true), 'page is scroll-locked and inert behind the paywall');
  assert((await page.getAttribute('#reader', 'data-open-index')) === '1', 'article 3 has not opened');

  await paywall(page).locator('input[name="tw-product"][value="plus_yearly"]').check({ force: true });
  await paywall(page).locator('#tw-cta').click();
  const dialog = page.locator(`${overlay} [role="dialog"]`);
  await dialog.waitFor({ state: 'visible', timeout: 20000 });
  const dialogText = await dialog.innerText();
  assert(/test mode/i.test(dialogText) && /No real charge/.test(dialogText), 'test dialog appears, labeled TEST, no real charge');
  assert(/Plus yearly/.test(dialogText) && /\$36\.00 \/ year/.test(dialogText), 'test dialog names the chosen plan (Plus yearly, $36.00 / year)');
  assert(await page.evaluate(() => { const r = document.querySelector('[data-tollwall-ui]').shadowRoot; return r.activeElement && r.activeElement.textContent === 'Simulate purchase'; }), 'focus is on the dialog\'s primary button');

  await dialog.locator('button', { hasText: 'Simulate purchase' }).click();
  await page.waitForSelector('#reader[data-open-index="3"]', { timeout: 20000 });
  assert(true, 'after the simulated purchase article 3 opens');
  assert(!(await page.$(overlay)), 'overlay is gone');
  assert(await entitled(page), "hasEntitlement('pro') is true");
  assert(await page.isVisible('#state-pro') && !(await page.isVisible('#state-free')), 'show-if / hide-if blocks flipped');
  assert(await page.evaluate(() => document.documentElement.classList.contains('tollwall-entitled-pro') && document.documentElement.style.overflow === '' && !document.querySelector('.sheet').inert), '<html> has tollwall-entitled-pro, page unlocked');

  assert(await page.isVisible('#manage'), 'the "Manage subscription" button appears once entitled');
  const [managePage] = await Promise.all([context.waitForEvent('page', { timeout: 20000 }), page.click('#manage')]);
  await managePage.waitForURL(/^https:\/\/pay\.tollwall\.com\/manage\/ms_/, { timeout: 20000 });
  await managePage.waitForLoadState('load');
  const manageText = await managePage.locator('body').innerText();
  assert(/Plus yearly/i.test(manageText), 'manage link opens a working subscription page for the anonymous test buyer (shows Plus yearly)');
  assert(await managePage.evaluate(() => window.opener === null), 'the manage tab has no opener');
  await managePage.close();
  await page.bringToFront();

  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#export')]);
  assert(download.suggestedFilename() === 'tollwall-reading-list.txt', 'declarative export link downloads once entitled');

  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.Tollwall && window.Tollwall.isConfigured());
  assert(await entitled(page), 'after reload: entitled straight from the cache');
  await ready(page);
  assert((await page.textContent('#readout-user')) === firstUser, 'after reload: same user');
  assert(await page.isVisible('#state-pro'), 'after reload: show-if block visible');
  await page.click('#articles [data-index="4"]');
  await page.waitForSelector('#reader[data-open-index="4"]');
  assert(!(await page.$(overlay)), 'after reload: article 4 opens with no paywall');

  await page.click('#restore');
  await page.waitForFunction(() => /Restored/.test(document.getElementById('action-toast').textContent), null, { timeout: 20000 });
  assert(true, 'restore button reports the active purchase');

  await page.click('#reset');
  await page.waitForFunction((u) => { const t = document.getElementById('readout-user').textContent; return t !== u && t.startsWith('$tw_anon:') && document.getElementById('readout-entitled').textContent === 'false'; }, firstUser, { timeout: 20000 });
  assert(!(await entitled(page)), 'reset: new anonymous user, not entitled');
  assert(await page.isVisible('#state-free') && !(await page.isVisible('#state-pro')), 'reset: blocks flipped back');
  assert(!(await page.getAttribute('#reader', 'data-open-index')), 'reset: the paid article closed');

  await openPaywall(page, 3);
  assert(true, 'reset: article 3 is gated again');
  await paywall(page).locator('[data-tw="close"]').click();
  await page.waitForSelector(overlay, { state: 'detached', timeout: 20000 });
  assert(!(await page.getAttribute('#reader', 'data-open-index')), 'closing the gated paywall does not open the article');

  await page.click('#export');
  await page.waitForSelector(`${overlay} iframe.on`, { timeout: 20000 });
  assert(true, 'export link is gated for the free user');
  await paywall(page).locator('#tw-cta').waitFor({ state: 'visible' });
  await paywall(page).locator('body').press('Escape');
  await page.waitForSelector(overlay, { state: 'detached', timeout: 20000 });
  assert(true, 'Esc inside the paywall closes it');

  // Esc with the focus on the host page, outside the frame: the SDK closes a closable paywall.
  await openPaywall(page, 5);
  await page.evaluate(() => { const f = document.querySelector('[data-tollwall-ui]').shadowRoot.querySelector('iframe'); f.blur(); window.focus(); });
  assert(await page.evaluate(() => { const r = document.querySelector('[data-tollwall-ui]').shadowRoot; return !r.activeElement; }), 'focus moved out of the paywall frame');
  await page.keyboard.press('Escape');
  await page.waitForSelector(overlay, { state: 'detached', timeout: 20000 });
  assert(!(await page.getAttribute('#reader', 'data-open-index')), 'Esc on the host closes the closable paywall (article stays shut)');

  // Page hidden -> the queued events leave with navigator.sendBeacon and ?pk=.
  await page.click('#articles [data-index="2"]');
  await page.waitForSelector('#reader[data-open-index="2"]');
  const [beacon] = await Promise.all([
    page.waitForResponse((r) => /\/v1\/sdk\/events\?pk=tw_pk_test_/.test(r.url()), { timeout: 20000 }),
    page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.visibilityState;
    }),
  ]);
  const beaconReq = beacon.request();
  assert(beacon.status() === 200 || beacon.status() === 202, `sendBeacon flush accepted by the API (${beacon.status()})`);
  assert(beaconReq.resourceType() === 'ping' && !beaconReq.headers().authorization, 'it was a beacon: no Authorization header, key in the query string');

  await page.waitForTimeout(2500); // let the event batch go out
  const foreign = [...hosts].filter((h) => !ALLOWED_HOSTS.includes(h));
  assert(foreign.length === 0, `no third-party requests (${[...hosts].join(', ')})`);
  console.log(`        (inside the paywall frame: ${[...frameHosts].join(', ')})`);
  assert((await context.cookies(BASE)).length === 0, 'no cookies set on the site');
  assert(problems.length === 0, 'no console errors or CSP violations' + (problems.length ? ': ' + problems.join(' | ') : ''));
  await context.close();
}

async function screenshots(browser) {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const width of [1440, 390]) {
    for (const scheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: scheme, deviceScaleFactor: 1, isMobile: width === 390, hasTouch: width === 390 });
      const page = await context.newPage();
      const shot = (name, opts = {}) => page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${scheme}.png`), ...opts });
      await page.goto(`${BASE}/demo`, { waitUntil: 'load' });
      await ready(page);
      await page.waitForFunction(() => document.getElementById('readout-json').textContent.includes('app_user_id'));
      await page.evaluate(() => document.fonts.ready);
      await page.click('#articles [data-index="2"]');
      await page.waitForSelector('#reader[data-open-index="2"]');
      await page.mouse.move(0, 0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot('demo', { fullPage: true });
      await openPaywall(page, 3);
      await page.waitForTimeout(400);
      await shot('paywall');
      await paywall(page).locator('#tw-cta').click();
      await page.locator(`${overlay} [role="dialog"]`).waitFor({ state: 'visible' });
      await page.waitForTimeout(300);
      await shot('test-dialog');
      await page.locator(`${overlay} [role="dialog"] button`, { hasText: 'Simulate purchase' }).click();
      await page.waitForSelector('#reader[data-open-index="3"]');
      await page.mouse.move(0, 0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(300);
      await shot('demo-entitled', { fullPage: true });
      await context.close();
      console.log(`  shots ${width}px ${scheme}`);
    }
  }
}

(async () => {
  const browser = await chromium.launch({ args: HOST_RULES ? [`--host-resolver-rules=${HOST_RULES}`] : [] });
  try {
    if (!process.env.SHOTS_ONLY) await flow(browser);
    if (SHOTS) await screenshots(browser);
    console.log(process.env.SHOTS_ONLY ? 'Screenshots written.' : `PASS (${step} checks)`);
  } catch (e) {
    console.error(e.message || e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
