import { describe, expect, it } from 'vitest';

import { CmdcodeApiKeyRejectedError, fetchCmdcodeQuotaSnapshot } from '../src/quota.ts';
import type { Fetcher } from '@floway-dev/http';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const routed = (routes: Record<string, () => Response>) => async (url: string) => {
  const parsed = new URL(String(url));
  const handler = routes[`${parsed.pathname}${parsed.search}`] ?? routes[parsed.pathname];
  return handler ? handler() : new Response('not found', { status: 404 });
};

describe('fetchCmdcodeQuotaSnapshot', () => {
  it('merges identity, credits, subscription and usage', async () => {
    const fetcher = routed({
      '/v1/whoami?limits=1': () => json({ org: { id: 'org_1' } }),
      '/v1/billing/credits?orgId=org_1': () => json({
        credits: { monthlyCredits: 30, purchasedCredits: 5, freeCredits: 0, belowThreshold: false },
        windowLimits: {
          limited: true,
          exceeded: 'five_hour',
          fiveHour: { used: 10, cap: 10, resetAt: '2030-01-01T00:00:00Z' },
          daily: { used_credits: 2, cap_credits: 20 },
        },
      }),
      '/v1/billing/subscriptions?orgId=org_1': () => json({ data: { planId: 'individual-pro', status: 'active' } }),
      '/v1/usage/summary?orgId=org_1': () => json({ totalCredits: 3 }),
    });
    const entry = await fetchCmdcodeQuotaSnapshot({ apiKey: 'k', baseUrl: 'https://api.example.com/', fetcher });
    expect(entry.data.fiveHour).toEqual({ used: 10, cap: 10, exceeded: true, resetAt: '2030-01-01T00:00:00.000Z' });
    expect(entry.data.daily?.used).toBe(2);
    expect(entry.data.plan).toMatchObject({ planId: 'individual-pro', name: 'Pro' });
    expect(entry.data.exceeded).toBe('five_hour');
    expect(entry.failures).toBeUndefined();
  });

  it('throws a distinct error when the key is rejected', async () => {
    const fetcher = async () => new Response('unauthorized', { status: 401 });
    await expect(fetchCmdcodeQuotaSnapshot({ apiKey: 'bad', baseUrl: 'https://api.example.com', fetcher }))
      .rejects.toBeInstanceOf(CmdcodeApiKeyRejectedError);
  });

  it('reports the configured CLI version override on quota requests', async () => {
    const versions: (string | null)[] = [];
    const fetcher: Fetcher = async (_url, init) => {
      versions.push(new Headers(init.headers as unknown as HeadersInit).get('x-command-code-version'));
      return json({ credits: { purchasedCredits: 2 } });
    };
    await fetchCmdcodeQuotaSnapshot({ apiKey: 'k', baseUrl: 'https://api.example.com', cliVersion: '9.9.9', fetcher });
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.every(version => version === '9.9.9')).toBe(true);
  });

  it('records endpoint failures while keeping partial data', async () => {
    const fetcher = routed({
      '/v1/billing/credits': () => json({ credits: { purchasedCredits: 2 } }),
    });
    const entry = await fetchCmdcodeQuotaSnapshot({ apiKey: 'k', baseUrl: 'https://api.example.com', fetcher });
    expect(entry.data.purchasedCredits).toBe(2);
    expect(entry.failures).toHaveLength(3);
  });
});
