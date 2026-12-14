// Entry of the script-tag build (dist/tollwall.js, global `Tollwall`). Configures itself from
//   <script src="https://js.tollwall.com/v1/tollwall.js" data-api-key="tw_pk_…"
//           data-user-id="…" data-user-signature="…" [data-clarity] [data-umami] defer></script>
import Tollwall from './index';

const script = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const apiKey = script && script.getAttribute('data-api-key');
// Optional adapters for analytics tools already on the page: data-clarity, data-umami.
if (script) {
  if (script.hasAttribute('data-clarity')) Tollwall.onEvent(Tollwall.clarity());
  if (script.hasAttribute('data-umami')) Tollwall.onEvent(Tollwall.umami());
}
if (apiKey) {
  try {
    Tollwall.configure({
      apiKey,
      appUserId: script.getAttribute('data-user-id') || undefined,
      userSignature: script.getAttribute('data-user-signature') || undefined,
    });
  } catch (e) {
    try { console.error(e); } catch { /* ignore */ }
  }
}

(globalThis as unknown as { Tollwall: typeof Tollwall }).Tollwall = Tollwall;
