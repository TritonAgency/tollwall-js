// The SDK's own UI: the full-viewport paywall overlay (an iframe on the hosted paywall origin), the
// loading veil, and the "Test purchase" dialog. Everything lives in one shadow root so host-page
// CSS cannot reach it, and styles are applied with a constructable stylesheet, which works under
// a Content-Security-Policy without 'unsafe-inline'.
import { isHttpsUrl, isTrustedMessage, parseBridgeMessage, type BridgeMessage } from './messages';
import type { Product } from './types';

const CSS = `
:host{all:initial;position:fixed;inset:0;z-index:2147483647;display:block;color-scheme:light dark;
--c:#fff9ec;--p:#fff;--i:#17132b;--s:#4a4563;--l:#e7dfcc;--t:#ff6b35;--m:#2ed3a6;--y:#ffd447;--d:#e5484d;--g:rgba(23,19,43,.05);--k:rgba(23,19,43,.55);
--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--disp:"Bricolage Grotesque",ui-rounded,"SF Pro Rounded",system-ui,sans-serif}
@media(prefers-color-scheme:dark){:host{--c:#12101f;--p:#1b1830;--i:#f4efe3;--s:#b5afc9;--l:#2e2a47;--t:#ff7a47;--m:#3fe0b3;--d:#ff6b70;--g:rgba(244,239,227,.05);--k:rgba(5,4,12,.7)}}
*{box-sizing:border-box}
.veil{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background-color:var(--c);
background-image:linear-gradient(var(--g) 1px,transparent 1px),linear-gradient(90deg,var(--g) 1px,transparent 1px);background-size:24px 24px;
font:500 12px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--i)}
.veil.thin{background:var(--k)}
.load{display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--p);border:1.5px solid var(--i);border-radius:999px}
.dot{width:10px;height:10px;border-radius:50%;background:var(--t);border:1.5px solid var(--i);animation:b 1s ease-in-out infinite alternate}
@keyframes b{to{background:var(--m);transform:scale(1.25)}}
iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:var(--c);opacity:0;transition:opacity .15s}
iframe.on{opacity:1}
.back{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--k)}
.card{width:100%;max-width:400px;padding:24px;background:var(--p);color:var(--i);border:1.5px solid var(--i);border-radius:12px;font:400 15px/1.5 var(--sans);text-align:left}
.chip{display:inline-block;padding:5px 10px;background:var(--y);color:#17132b;border:1.5px solid var(--i);border-radius:999px;font:600 11px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;transform:rotate(-2deg)}
h2{margin:14px 0 6px;font:700 24px/1.15 var(--disp);letter-spacing:-.01em}
p{margin:0;color:var(--s)}
.prod{margin:14px 0;padding:12px 14px;border:1.5px dashed var(--i);border-radius:10px;color:var(--i);font-weight:600}
.prod small{display:block;margin-top:2px;font:500 12px/1.4 var(--mono);letter-spacing:.04em;color:var(--s)}
.err{margin-top:12px;color:var(--d);font-weight:500}
.row{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
button{flex:1 1 auto;min-height:44px;padding:0 18px;white-space:nowrap;border:2px solid var(--i);border-radius:999px;background:var(--p);color:var(--i);font:600 12px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
button.go{background:var(--t);color:#17132b}
button:hover{box-shadow:2px 2px 0 var(--i)}
button:focus-visible,iframe:focus-visible{outline:3px solid var(--m);outline-offset:2px}
button:disabled{opacity:.6;cursor:default;box-shadow:none}
@media(prefers-reduced-motion:reduce){.dot{animation:none}iframe{transition:none}}
`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

let sheet: CSSStyleSheet | null = null;

function createHost(): { host: HTMLElement; root: ShadowRoot } {
  const host = h('div');
  host.setAttribute('data-tollwall-ui', '');
  const root = host.attachShadow({ mode: 'open' });
  try {
    if (!sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); }
    root.adoptedStyleSheets = [sheet];
  } catch {
    // Browsers without constructable stylesheets: a <style> element (needs style-src 'unsafe-inline' under a CSP).
    root.appendChild(h('style', '', CSS));
  }
  return { host, root };
}

function veil(label: string, thin = false): HTMLElement {
  const v = h('div', thin ? 'veil thin' : 'veil');
  const box = h('div', 'load');
  box.setAttribute('role', 'status');
  box.append(h('span', 'dot'), h('span', '', label));
  v.appendChild(box);
  return v;
}

/** Page lock while SDK UI is up: no scrolling, and everything else is inert (which also traps focus). */
function lockPage(host: HTMLElement): () => void {
  const root = document.documentElement;
  const prevOverflow = root.style.overflow;
  const prevFocus = document.activeElement as HTMLElement | null;
  root.style.overflow = 'hidden';
  const inerted: HTMLElement[] = [];
  for (const el of Array.from(document.body.children) as HTMLElement[]) {
    if (el !== host && !el.inert) { el.inert = true; inerted.push(el); }
  }
  return () => {
    root.style.overflow = prevOverflow;
    for (const el of inerted) el.inert = false;
    try { if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true }); } catch { /* gone */ }
  };
}

export interface OverlayHandlers {
  /** A validated bridge message other than `ready` and `open_url`. */
  onMessage(msg: BridgeMessage): void;
  /** The paywall never became ready (blocked, offline, timeout) or was dismissed before it loaded. */
  onFail(reason: string): void;
}

export interface Overlay {
  /** Host -> page: `{ type: "state", purchasing, error? }`. */
  setState(state: { purchasing: boolean; error?: string }): void;
  /** Shows the "Test purchase" dialog. Resolves true to simulate the purchase, false on cancel. */
  confirmTest(product: Product): Promise<boolean>;
  close(): void;
}

export const READY_TIMEOUT_MS = 12000;

/** `closable`: whether the paywall may be closed (its `close_button`); null when not known yet. */
export function openOverlay(url: string, payOrigin: string, handlers: OverlayHandlers, closable: boolean | null = null): Overlay {
  const { host, root } = createHost();
  const loading = veil('Loading paywall');
  const frame = h('iframe');
  frame.title = 'Paywall';
  // The paywall page needs scripts, and its own origin so our origin check on its messages holds.
  // Nothing else: no forms, popups, top navigation, downloads or device features.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.setAttribute('allow', '');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.src = url;
  root.append(loading, frame);
  document.body.appendChild(host);
  const unlock = lockPage(host);

  let ready = false;
  let closed = false;
  let dialogCancel: (() => void) | null = null;

  const onMessage = (e: MessageEvent) => {
    if (closed || !isTrustedMessage(e, payOrigin, frame.contentWindow)) return;
    const msg = parseBridgeMessage(e.data);
    if (!msg) return;
    if (msg.type === 'ready') {
      ready = true;
      if (msg.closable !== null) closable = msg.closable; // the page knows best
      clearTimeout(timer);
      frame.classList.add('on');
      loading.remove();
      try { frame.focus({ preventScroll: true }); } catch { /* ignore */ }
    } else if (msg.type === 'open_url') {
      if (isHttpsUrl(msg.url)) window.open(msg.url, '_blank', 'noopener,noreferrer');
    } else if (ready && !dialogCancel) {
      handlers.onMessage(msg);
    }
  };
  // Keys pressed inside the iframe never reach this document: the paywall page handles its own
  // Esc. This covers focus that is on the host (loading, dialog, focus pulled out of the frame):
  // Esc closes a paywall that allows closing, and never one that does not.
  const onKey = (e: KeyboardEvent) => {
    if (closed || e.key !== 'Escape') return;
    e.preventDefault();
    if (dialogCancel) dialogCancel();
    else if (!ready) handlers.onFail('dismissed');
    else if (closable) handlers.onMessage({ type: 'close' });
    else { try { frame.focus({ preventScroll: true }); } catch { /* ignore */ } }
  };
  window.addEventListener('message', onMessage);
  document.addEventListener('keydown', onKey, true);
  const timer = setTimeout(() => { if (!ready && !closed) handlers.onFail('timeout'); }, READY_TIMEOUT_MS);

  return {
    setState(state) {
      if (closed || !frame.contentWindow) return;
      try { frame.contentWindow.postMessage({ type: 'state', purchasing: state.purchasing, error: state.error }, payOrigin); } catch { /* frame gone */ }
    },
    confirmTest(product) {
      return new Promise<boolean>((resolve) => {
        const back = h('div', 'back');
        const card = h('div', 'card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-labelledby', 'tw-t');
        card.setAttribute('aria-describedby', 'tw-d');
        const title = h('h2', '', 'Test purchase');
        title.id = 'tw-t';
        const desc = h('p', '', 'This project is in test mode. No real charge is made: this only simulates a successful purchase.');
        desc.id = 'tw-d';
        const prod = h('div', 'prod', product.name);
        prod.appendChild(h('small', '', product.price.formatted_period));
        const ok = h('button', 'go', 'Simulate purchase');
        const cancel = h('button', '', 'Cancel');
        ok.type = cancel.type = 'button';
        const row = h('div', 'row');
        row.append(ok, cancel);
        card.append(h('span', 'chip', 'Test mode'), title, desc, prod, row);
        back.appendChild(card);
        frame.inert = true;
        root.appendChild(back);
        const finish = (result: boolean) => {
          if (!dialogCancel) return;
          dialogCancel = null;
          back.remove();
          frame.inert = false;
          if (!closed && !result) { try { frame.focus({ preventScroll: true }); } catch { /* ignore */ } }
          resolve(result);
        };
        dialogCancel = () => finish(false);
        ok.addEventListener('click', () => finish(true));
        cancel.addEventListener('click', () => finish(false));
        // Two buttons: Tab and Shift+Tab simply swap between them.
        card.addEventListener('keydown', (e) => {
          if (e.key !== 'Tab') return;
          e.preventDefault();
          (root.activeElement === ok ? cancel : ok).focus();
        });
        ok.focus();
      });
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (dialogCancel) dialogCancel();
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey, true);
      host.remove();
      unlock();
    },
  };
}

/** A translucent "working" veil with no iframe, e.g. while a purchase is confirmed after Stripe. */
export function showVeil(label: string): () => void {
  const { host, root } = createHost();
  root.appendChild(veil(label, true));
  document.body.appendChild(host);
  const unlock = lockPage(host);
  let gone = false;
  return () => {
    if (gone) return;
    gone = true;
    host.remove();
    unlock();
  };
}
