import { describe, expect, it } from 'vitest';
import { bucketFor, evaluatePlacement } from '../src/evaluate';
import fixtures from './fixtures/placements.json';

interface Case {
  name: string; placement: any; active_entitlements: string[]; params: any; user: any; device: any; app_user_id: string;
  expected: { outcome: string; rule_id: string | null; variant_id: string | null; paywall_id: string | null; bucket?: number };
}
const cases = (fixtures as unknown as { cases: Case[] }).cases;

describe('placement evaluation: shared fixtures', () => {
  it('has all 72 cases', () => { expect(cases.length).toBe(72); });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await evaluatePlacement({
      placement: c.placement, active_entitlements: c.active_entitlements, params: c.params, user: c.user, device: c.device, app_user_id: c.app_user_id,
    });
    const { bucket, ...expected } = c.expected;
    expect(got).toEqual(expected);
    if (typeof bucket === 'number' && c.expected.rule_id) expect(await bucketFor(c.app_user_id, c.expected.rule_id)).toBe(bucket);
  });
});

describe('bucketFor', () => {
  it('is stable, in range, and uses UTF-8', async () => {
    const a = await bucketFor('u_1', 'rule_a');
    expect(a).toBe(await bucketFor('u_1', 'rule_a'));
    for (const id of ['u_1', 'ü', '$tw_anon:1b4e28ba-2fa1-11d2-883f-0016d3cca427', '']) {
      const b = await bucketFor(id, 'rule_a');
      expect(Number.isInteger(b) && b >= 0 && b < 100).toBe(true);
    }
  });
});
