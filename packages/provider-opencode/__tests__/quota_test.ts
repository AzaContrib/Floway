import { describe, expect, it } from 'vitest';

import { fetchOpencodeQuota, OpencodeApiKeyRejectedError } from '../src/quota.ts';

const body = {
  usage: {
    rolling: { status: 'ok', percent: 1, resetsAt: '2026-12-09T12:13:43.000Z' },
    weekly: { status: 'ok', percent: 2, resetsAt: '2026-12-14T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 0, resetsAt: '2027-01-09T00:00:18.000Z' },
  },
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('fetchOpencodeQuota', () => {
  it('reads all three Go plan windows', async () => {
    const entry = await fetchOpencodeQuota({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'k' }, async () => json(body));
    expect(entry.data.rolling).toEqual({ status: 'ok', usedPercent: 1, remainingPercent: 99, resetsAt: '2026-12-09T12:13:43.000Z' });
    expect(entry.data.weekly.remainingPercent).toBe(98);
  });

  it('rejects a rejected key distinctly', async () => {
    await expect(fetchOpencodeQuota({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'bad' }, async () => new Response('no', { status: 401 })))
      .rejects.toBeInstanceOf(OpencodeApiKeyRejectedError);
  });

  it('rejects a partial usage answer', async () => {
    await expect(fetchOpencodeQuota({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'k' }, async () => json({ usage: { rolling: body.usage.rolling } })))
      .rejects.toThrow(/weekly/);
  });
});
