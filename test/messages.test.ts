import { describe, expect, it } from 'vitest';
import { isHttpsUrl, isTrustedMessage, parseBridgeMessage } from '../src/messages';

describe('parseBridgeMessage', () => {
  it('accepts the five message types', () => {
    expect(parseBridgeMessage({ v: 1, type: 'ready' })).toEqual({ type: 'ready', closable: null, gated: null });
    expect(parseBridgeMessage({ v: 1, type: 'ready', close_button: false, gated: true })).toEqual({ type: 'ready', closable: false, gated: true });
    expect(parseBridgeMessage({ v: 1, type: 'ready', close_button: 'yes', gated: 1 })).toEqual({ type: 'ready', closable: null, gated: null });
    expect(parseBridgeMessage({ v: 1, type: 'purchase', product_identifier: 'plus_monthly' })).toEqual({ type: 'purchase', product_identifier: 'plus_monthly' });
    expect(parseBridgeMessage({ v: 1, type: 'restore' })).toEqual({ type: 'restore' });
    expect(parseBridgeMessage({ v: 1, type: 'close' })).toEqual({ type: 'close' });
    expect(parseBridgeMessage({ v: 1, type: 'open_url', url: 'https://example.com/terms' })).toEqual({ type: 'open_url', url: 'https://example.com/terms' });
  });

  it('accepts the JSON string form', () => {
    expect(parseBridgeMessage('{"v":1,"type":"close"}')).toEqual({ type: 'close' });
  });

  it.each([
    ['null', null], ['a number', 7], ['an array', [1]], ['not JSON', '{nope'], ['a huge string', 'x'.repeat(5000)],
    ['no version', { type: 'close' }], ['another version', { v: 2, type: 'close' }], ['version as a string', { v: '1', type: 'close' }],
    ['an unknown type', { v: 1, type: 'navigate' }], ['the host-to-page type', { v: 1, type: 'state', purchasing: false }],
    ['purchase without a product', { v: 1, type: 'purchase' }],
    ['purchase with a bad identifier', { v: 1, type: 'purchase', product_identifier: '../x' }],
    ['purchase with a non-string', { v: 1, type: 'purchase', product_identifier: { a: 1 } }],
    ['open_url over http', { v: 1, type: 'open_url', url: 'http://example.com' }],
    ['open_url with a javascript: URL', { v: 1, type: 'open_url', url: 'javascript:alert(1)' }],
    ['open_url with a relative URL', { v: 1, type: 'open_url', url: '/x' }],
  ])('rejects %s', (_n, data) => { expect(parseBridgeMessage(data)).toBeNull(); });
});

describe('isTrustedMessage', () => {
  const frame = {};
  it('needs both the paywall origin and our frame as the source', () => {
    expect(isTrustedMessage({ origin: 'https://pay.tollwall.com', source: frame }, 'https://pay.tollwall.com', frame)).toBe(true);
    expect(isTrustedMessage({ origin: 'https://evil.example', source: frame }, 'https://pay.tollwall.com', frame)).toBe(false);
    expect(isTrustedMessage({ origin: 'https://pay.tollwall.com', source: {} }, 'https://pay.tollwall.com', frame)).toBe(false);
    expect(isTrustedMessage({ origin: 'https://pay.tollwall.com.evil.example', source: frame }, 'https://pay.tollwall.com', frame)).toBe(false);
    expect(isTrustedMessage({ origin: 'null', source: frame }, 'https://pay.tollwall.com', frame)).toBe(false);
    expect(isTrustedMessage({ origin: 'https://pay.tollwall.com', source: null }, 'https://pay.tollwall.com', null)).toBe(false);
  });
});

describe('isHttpsUrl', () => {
  it('only passes absolute https URLs', () => {
    expect(isHttpsUrl('https://a.example/x?y=1')).toBe(true);
    expect(isHttpsUrl('HTTPS://a.example')).toBe(true);
    expect(isHttpsUrl('http://a.example')).toBe(false);
    expect(isHttpsUrl('data:text/html,x')).toBe(false);
    expect(isHttpsUrl('')).toBe(false);
  });
});
