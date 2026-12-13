import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachDom, type DomBinding, type DomClient } from '../src/dom';
import type { RegisterResult } from '../src/types';
import { info, settle } from './helpers';

let binding: DomBinding;
let allow = true;
let client: DomClient & { register: ReturnType<typeof vi.fn>; restore: ReturnType<typeof vi.fn>; openManage: ReturnType<typeof vi.fn> };

beforeEach(() => {
  document.documentElement.className = '';
  document.body.innerHTML = '';
  allow = true;
  client = {
    register: vi.fn(async (placement: string, _params?: unknown, feature?: () => unknown): Promise<RegisterResult> => {
      await Promise.resolve();
      if (allow && feature) feature();
      return { placement, outcome: allow ? 'allowed' : 'declined' };
    }),
    restore: vi.fn(async () => info('u_1', true)),
    openManage: vi.fn(async () => {}),
  };
  binding = attachDom(client);
});
afterEach(() => binding.detach());

const html = (s: string) => { document.body.innerHTML = s; };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

describe('show-if / hide-if', () => {
  it('toggles hidden from the active entitlements', () => {
    html('<p id="a" data-tollwall-show-if="pro">pro</p><p id="b" data-tollwall-hide-if="pro">free</p>');
    binding.apply([], true);
    expect($('#a').hidden).toBe(true);
    expect($('#b').hidden).toBe(false);
    binding.apply(['pro'], true);
    expect($('#a').hidden).toBe(false);
    expect($('#b').hidden).toBe(true);
    binding.apply([], true);
    expect($('#a').hidden).toBe(true);
  });

  it('treats a list as "any of"', () => {
    html('<p id="a" data-tollwall-show-if="pro team">x</p><p id="b" data-tollwall-hide-if="pro,team">y</p>');
    binding.apply(['team'], true);
    expect($('#a').hidden).toBe(false);
    expect($('#b').hidden).toBe(true);
  });

  it('sets tollwall-ready and tollwall-entitled-<id> on <html>', () => {
    const cl = document.documentElement.classList;
    binding.apply([], false);
    expect(cl.contains('tollwall-ready')).toBe(false);
    binding.apply(['pro'], true);
    expect(cl.contains('tollwall-ready')).toBe(true);
    expect(cl.contains('tollwall-entitled-pro')).toBe(true);
    binding.apply([], true);
    expect(cl.contains('tollwall-entitled-pro')).toBe(false);
    expect(cl.contains('tollwall-ready')).toBe(true);
  });

  it('picks up elements added later', async () => {
    binding.apply(['pro'], true);
    const el = document.createElement('div');
    el.setAttribute('data-tollwall-hide-if', 'pro');
    document.body.appendChild(el);
    await settle();
    expect(el.hidden).toBe(true);
  });
});

describe('data-tollwall-placement', () => {
  it('holds the click, registers with the parsed params, then lets the click through once', async () => {
    html('<button id="b" data-tollwall-placement="export" data-tollwall-params=\'{"format":"pdf","n":2}\'><span id="inner">Export</span></button>');
    const handler = vi.fn();
    $('#b').addEventListener('click', handler);
    const results = vi.fn();
    document.addEventListener('tollwall:result', (e) => results((e as CustomEvent).detail));
    $('#inner').click();
    expect(handler).not.toHaveBeenCalled();
    expect($('#b').getAttribute('aria-busy')).toBe('true');
    await settle();
    expect(client.register).toHaveBeenCalledTimes(1);
    expect(client.register.mock.calls[0].slice(0, 2)).toEqual(['export', { format: 'pdf', n: 2 }]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect($('#b').hasAttribute('aria-busy')).toBe(false);
    expect(results).toHaveBeenCalledWith({ placement: 'export', outcome: 'allowed' });
    // The pass is single-use: the next click is gated again.
    $('#b').click();
    await settle();
    expect(client.register).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('swallows the click when the paywall is declined', async () => {
    allow = false;
    html('<a id="a" href="#gated" data-tollwall-placement="read">Read</a>');
    const handler = vi.fn();
    $('#a').addEventListener('click', handler);
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    $('#a').dispatchEvent(ev);
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores a second click while the first is being decided', async () => {
    html('<button id="b" data-tollwall-placement="export">Export</button>');
    $('#b').click();
    $('#b').click();
    await settle();
    expect(client.register).toHaveBeenCalledTimes(1);
  });

  it('uses {} for missing or invalid params', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    html('<button id="a" data-tollwall-placement="x">A</button><button id="b" data-tollwall-placement="y" data-tollwall-params="[1]">B</button><button id="c" data-tollwall-placement="z" data-tollwall-params="{oops">C</button>');
    $('#a').click(); $('#b').click(); $('#c').click();
    await settle();
    expect(client.register.mock.calls.map((c) => c[1])).toEqual([{}, {}, {}]);
  });

  it('gates a form submit and resubmits when allowed', async () => {
    html('<form id="f" data-tollwall-placement="signup"><input name="q" value="1"><button id="s" type="submit">Go</button></form>');
    const form = $<HTMLFormElement>('#f');
    const submitted = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener('submit', submitted);
    const requestSubmit = vi.spyOn(form, 'requestSubmit').mockImplementation(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(submitted).not.toHaveBeenCalled();
    await settle();
    expect(client.register.mock.calls[0][0]).toBe('signup');
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('does not resubmit a form when declined', async () => {
    allow = false;
    html('<form id="f" data-tollwall-placement="signup"><button type="submit">Go</button></form>');
    const submitted = vi.fn();
    $('#f').addEventListener('submit', submitted);
    $('#f').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(submitted).not.toHaveBeenCalled();
  });

  it('leaves ordinary clicks alone', () => {
    html('<button id="b">Plain</button>');
    const handler = vi.fn();
    $('#b').addEventListener('click', handler);
    $('#b').click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(client.register).not.toHaveBeenCalled();
  });

  it('remembers which element was triggered and can resume it', async () => {
    html('<button data-tollwall-placement="export">1</button><button id="two" data-tollwall-placement="export">2</button><button data-tollwall-placement="other">3</button>');
    $('#two').click();
    await settle();
    expect(binding.lastTriggerIndex('export')).toBe(1);
    expect(binding.lastTriggerIndex('other')).toBe(-1);
    const handler = vi.fn();
    $('#two').addEventListener('click', handler);
    binding.resume('export', 1);
    await settle();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('stops listening after detach', () => {
    html('<button id="b" data-tollwall-placement="export">Export</button>');
    binding.detach();
    $('#b').click();
    expect(client.register).not.toHaveBeenCalled();
  });
});

describe('data-tollwall-action="restore"', () => {
  it('restores and reports the result on the element', async () => {
    html('<button id="r" data-tollwall-action="restore">Restore</button>');
    const done = vi.fn();
    $('#r').addEventListener('tollwall:restore', (e) => done((e as CustomEvent).detail));
    $('#r').click();
    expect($('#r').classList.contains('tollwall-busy')).toBe(true);
    await settle();
    expect(client.restore).toHaveBeenCalledTimes(1);
    expect(done.mock.calls[0][0].customerInfo.active_entitlements).toEqual(['pro']);
    expect($('#r').classList.contains('tollwall-busy')).toBe(false);
  });

  it('reports a failure instead of throwing', async () => {
    client.restore.mockRejectedValueOnce(new Error('offline'));
    html('<button id="r" data-tollwall-action="restore">Restore</button>');
    const done = vi.fn();
    $('#r').addEventListener('tollwall:restore', (e) => done((e as CustomEvent).detail));
    $('#r').click();
    await settle();
    expect(done.mock.calls[0][0].error).toBeInstanceOf(Error);
  });
});

describe('data-tollwall-action="manage"', () => {
  it('opens the subscription page from inside the click and reports the result', async () => {
    html('<button id="m" data-tollwall-action="manage"><span id="in">Manage</span></button>');
    const done = vi.fn();
    $('#m').addEventListener('tollwall:manage', (e) => done((e as CustomEvent).detail));
    $('#in').click();
    expect(client.openManage).toHaveBeenCalledTimes(1); // synchronously, within the user gesture
    expect(client.restore).not.toHaveBeenCalled();
    await settle();
    expect(done).toHaveBeenCalledWith({ error: null });
    expect($('#m').classList.contains('tollwall-busy')).toBe(false);
  });

  it('reports a failure on the element', async () => {
    client.openManage.mockRejectedValueOnce(new Error('user_signature_required'));
    html('<a id="m" href="#" data-tollwall-action="manage">Manage</a>');
    const done = vi.fn();
    $('#m').addEventListener('tollwall:manage', (e) => done((e as CustomEvent).detail));
    $('#m').click();
    await settle();
    expect(done.mock.calls[0][0].error).toBeInstanceOf(Error);
  });

  it('ignores unknown actions', () => {
    html('<button id="x" data-tollwall-action="explode">X</button>');
    $('#x').click();
    expect(client.openManage).not.toHaveBeenCalled();
    expect(client.restore).not.toHaveBeenCalled();
  });
});
