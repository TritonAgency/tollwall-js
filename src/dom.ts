// Declarative, no-code bindings:
//   data-tollwall-placement="name" [data-tollwall-params='{"k":1}']   gate a click or a form submit
//   data-tollwall-show-if="pro" / data-tollwall-hide-if="pro"         toggle `hidden` from CustomerInfo
//   data-tollwall-action="restore"                                    restore purchases on click
//   data-tollwall-action="manage"                                     open the subscription page
// plus the classes `tollwall-ready` and `tollwall-entitled-<id>` on <html>.
import type { CustomerInfo, Params, RegisterResult } from './types';

export interface DomClient {
  register(placement: string, params?: Params, feature?: () => unknown): Promise<RegisterResult>;
  restore(): Promise<CustomerInfo>;
  openManage(): Promise<void>;
}

export interface DomBinding {
  /** Reflects the active entitlements in the document. `ready` adds `tollwall-ready`. */
  apply(active: string[], ready: boolean): void;
  /** Index of the last gated element that was triggered, among those with the same placement. */
  lastTriggerIndex(placement: string): number;
  /** Re-runs the gated element after a purchase that left the page (Stripe). */
  resume(placement: string, index: number): void;
  detach(): void;
}

const PLACEMENT = 'data-tollwall-placement';
const PARAMS = 'data-tollwall-params';
const SHOW = 'data-tollwall-show-if';
const HIDE = 'data-tollwall-hide-if';
const ACTION = 'data-tollwall-action';
const CLASS_PREFIX = 'tollwall-entitled-';
const BUSY = 'tollwall-busy';

function readParams(el: Element): Params {
  const raw = el.getAttribute(PARAMS);
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Params;
  } catch { /* fall through */ }
  try { console.warn('[TollWall] ' + PARAMS + ' must be a JSON object:', raw); } catch { /* ignore */ }
  return {};
}

const list = (v: string | null) => (v || '').split(/[\s,]+/).filter(Boolean);
const notify = (el: Element, name: string, detail: unknown) => {
  try { el.dispatchEvent(new CustomEvent('tollwall:' + name, { bubbles: true, detail })); } catch { /* ignore */ }
};

export function attachDom(client: DomClient): DomBinding {
  const doc = document;
  const root = doc.documentElement;
  const passes = new WeakSet<Element>(); // elements whose next click / submit goes through untouched
  let active: string[] = [];
  let last: Element | null = null;
  let scheduled = false;

  const gate = (el: Element, proceed: () => void) => {
    if (el.classList.contains(BUSY)) return;
    last = el;
    el.classList.add(BUSY);
    el.setAttribute('aria-busy', 'true');
    const done = () => { el.classList.remove(BUSY); el.removeAttribute('aria-busy'); };
    client.register(el.getAttribute(PLACEMENT) || '', readParams(el), () => {
      done();
      passes.add(el);
      proceed();
      passes.delete(el);
    }).then((result) => { done(); notify(el, 'result', result); }, done);
  };

  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target || !target.closest) return;
    const action = target.closest('[' + ACTION + ']');
    const kind = action && action.getAttribute(ACTION);
    if (action && (kind === 'restore' || kind === 'manage')) {
      e.preventDefault();
      if (action.classList.contains(BUSY)) return;
      action.classList.add(BUSY);
      action.setAttribute('aria-busy', 'true');
      const done = () => { action.classList.remove(BUSY); action.removeAttribute('aria-busy'); };
      if (kind === 'manage') {
        // Called inside the click so the new tab counts as opened by the user.
        client.openManage().then(
          () => { done(); notify(action, 'manage', { error: null }); },
          (error) => { done(); notify(action, 'manage', { error }); },
        );
      } else {
        client.restore().then(
          (info) => { done(); notify(action, 'restore', { customerInfo: info, error: null }); },
          (error) => { done(); notify(action, 'restore', { customerInfo: null, error }); },
        );
      }
      return;
    }
    const el = target.closest('[' + PLACEMENT + ']');
    // A gated <form> is handled on submit, so that Enter in a field is covered too.
    if (!el || el.tagName === 'FORM' || passes.has(el)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    gate(el, () => (el as HTMLElement).click());
  };

  const onSubmit = (e: SubmitEvent) => {
    const form = e.target as HTMLFormElement | null;
    if (!form || !form.hasAttribute || !form.hasAttribute(PLACEMENT) || passes.has(form)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const submitter = e.submitter || undefined;
    gate(form, () => {
      if (form.requestSubmit) form.requestSubmit(submitter);
      else form.submit();
    });
  };

  const paint = () => {
    scheduled = false;
    const on = (ids: string[]) => ids.some((id) => active.indexOf(id) >= 0);
    doc.querySelectorAll('[' + SHOW + ']').forEach((el) => { (el as HTMLElement).hidden = !on(list(el.getAttribute(SHOW))); });
    doc.querySelectorAll('[' + HIDE + ']').forEach((el) => { (el as HTMLElement).hidden = on(list(el.getAttribute(HIDE))); });
  };

  // No-code builders render late and re-render often: keep new elements in sync.
  const observer = typeof MutationObserver !== 'undefined'
    ? new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        Promise.resolve().then(paint);
      })
    : null;
  if (observer) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: [SHOW, HIDE] });
  const onLoaded = () => paint();
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('submit', onSubmit, true);
  doc.addEventListener('DOMContentLoaded', onLoaded);

  return {
    apply(next, ready) {
      active = next.slice();
      for (const c of Array.from(root.classList)) {
        if (c.indexOf(CLASS_PREFIX) === 0 && active.indexOf(c.slice(CLASS_PREFIX.length)) < 0) root.classList.remove(c);
      }
      for (const id of active) root.classList.add(CLASS_PREFIX + id.replace(/[^\w-]/g, '_'));
      paint();
      if (ready) root.classList.add('tollwall-ready');
    },
    lastTriggerIndex(placement) {
      if (!last || last.getAttribute(PLACEMENT) !== placement) return -1;
      return Array.from(doc.querySelectorAll('[' + PLACEMENT + ']')).filter((el) => el.getAttribute(PLACEMENT) === placement).indexOf(last);
    },
    resume(placement, index) {
      const el = Array.from(doc.querySelectorAll('[' + PLACEMENT + ']')).filter((x) => x.getAttribute(PLACEMENT) === placement)[index] as HTMLElement | undefined;
      if (el) el.click(); // goes through `register` again: the customer is entitled now
    },
    detach() {
      if (observer) observer.disconnect();
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('submit', onSubmit, true);
      doc.removeEventListener('DOMContentLoaded', onLoaded);
    },
  };
}
