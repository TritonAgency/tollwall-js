// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '../src/server';
import vector from './fixtures/webhook-signature.json';

const now = vector.timestamp * 1000;
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { expect(e).toBeInstanceOf(WebhookVerificationError); return (e as WebhookVerificationError).code; } };

describe('verifyWebhook (shared test vector, API SPEC §8)', () => {
  it('accepts the vector and returns the parsed event', async () => {
    const ev = await verifyWebhook<WebhookEvent>(vector.body, vector.header, vector.secret, { now });
    expect(ev.id).toBe(vector.event_id);
    expect(ev).toMatchObject({ type: 'initial_purchase', environment: 'test', entitlements: ['pro'] });
  });

  it('accepts the raw body as bytes too', async () => {
    const bytes = new TextEncoder().encode(vector.body);
    expect((await verifyWebhook(bytes, vector.header, vector.secret, { now })) as WebhookEvent).toMatchObject({ id: vector.event_id });
    expect((await verifyWebhook(bytes.buffer, vector.header, vector.secret, { now })) as WebhookEvent).toMatchObject({ id: vector.event_id });
  });

  it('tolerates spaces, extra fields and a second signature in the header', async () => {
    const header = `t=${vector.timestamp}, v1=${'0'.repeat(64)}, v0=x, v1=${vector.signature.toUpperCase()}`;
    expect(await code(verifyWebhook(vector.body, header, vector.secret, { now }))).toBe('ok');
  });

  it('enforces the timestamp tolerance (default 300 s)', async () => {
    expect(await code(verifyWebhook(vector.body, vector.header, vector.secret, { now: now + 300_000 }))).toBe('ok');
    expect(await code(verifyWebhook(vector.body, vector.header, vector.secret, { now: now + 301_000 }))).toBe('timestamp_out_of_tolerance');
    expect(await code(verifyWebhook(vector.body, vector.header, vector.secret, { now: now - 301_000 }))).toBe('timestamp_out_of_tolerance');
    expect(await code(verifyWebhook(vector.body, vector.header, vector.secret, { now: now + 3_600_000, toleranceSec: 3600 }))).toBe('ok');
    expect(await code(verifyWebhook(vector.body, vector.header, vector.secret))).toBe('timestamp_out_of_tolerance');
  });

  it('rejects a changed body, a wrong secret and a re-serialized body', async () => {
    expect(await code(verifyWebhook(vector.body.replace('user_123', 'user_124'), vector.header, vector.secret, { now }))).toBe('signature_mismatch');
    expect(await code(verifyWebhook(vector.body + '\n', vector.header, vector.secret, { now }))).toBe('signature_mismatch');
    expect(await code(verifyWebhook(JSON.stringify(JSON.parse(vector.body), null, 2), vector.header, vector.secret, { now }))).toBe('signature_mismatch');
    expect(await code(verifyWebhook(vector.body, vector.header, 'whsec_tw_wrongwrongwrongwrongwrongwrong', { now }))).toBe('signature_mismatch');
    const timeShifted = vector.header.replace(`t=${vector.timestamp}`, `t=${vector.timestamp + 1}`);
    expect(await code(verifyWebhook(vector.body, timeShifted, vector.secret, { now }))).toBe('signature_mismatch');
  });

  it('names what is missing or malformed', async () => {
    expect(await code(verifyWebhook(vector.body, null, vector.secret, { now }))).toBe('missing_header');
    expect(await code(verifyWebhook(vector.body, '', vector.secret, { now }))).toBe('missing_header');
    expect(await code(verifyWebhook(vector.body, vector.header, '', { now }))).toBe('missing_secret');
    for (const h of ['garbage', `t=${vector.timestamp}`, `v1=${vector.signature}`, `t=abc,v1=${vector.signature}`, `t=${vector.timestamp},v1=xyz`])
      expect(await code(verifyWebhook(vector.body, h, vector.secret, { now })), h).toBe('malformed_header');
    expect(await code(verifyWebhook(JSON.parse(vector.body) as never, vector.header, vector.secret, { now }))).toBe('invalid_body');
  });
});
