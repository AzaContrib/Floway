import { expect, test } from 'vitest';

import { assertExperientialLabsUpstreamRecord } from '../src/config.ts';
import { refreshExperientialLabsUsageProbe, runExperientialLabsScheduledTask } from '../src/probe.ts';
import { testFetcher, withMockedFetch } from '@floway-dev/test-utils';
import type { UpstreamRecord, UpstreamRuntimeRepo } from '@floway-dev/upstream';
import { readExperientialLabsUpstreamState } from '@floway-dev/upstream-experiential-labs-shared';

const credits = {
  data: {
    total_credits: 31,
    total_usage: 1.25,
    plan: {
      tier: 'pro',
      allowance: {
        today: { used_credits: 150, limit_credits: 700, remaining_credits: 550, resets_at: '2026-12-20T00:00:00Z' },
        billing_cycle: null,
      },
    },
  },
};

const key = {
  data: {
    label: 'test',
    usage: 0.5,
    limit: 10,
    limit_remaining: 7.5,
    limit_reset: 'monthly',
    is_free_tier: false,
    usage_daily: 0.1,
    usage_weekly: 0.3,
    usage_monthly: 0.5,
  },
};

const record = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord => ({
  id: 'up_exp',
  kind: 'experiential-labs',
  name: 'Experiential Labs',
  enabled: true,
  usageRefreshIntervalMinutes: 5,
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
  config: { apiKey: 'xpl_test_key' },
  state: null,
  optionOverrides: {},
  modelFilterMode: 'blacklist',
  disabledPublicModelIds: [],
  enabledPublicModelIds: [],
  proxyFallbackList: [],
  modelPrefix: null,
  hue: 210,
  ...overrides,
});

const setupRepo = (initial: unknown = null, version = 1) => {
  let state = initial;
  let currentVersion = version;
  const metrics: Array<{ name: string; labels: Record<string, string | number | boolean | null>; value: number; timestamp: number }> = [];
  const repo: UpstreamRuntimeRepo = {
    recordUpstreamMetric: async (_upstreamId, name, labels, value, timestamp) => {
      metrics.push({ name, labels: { ...labels }, value, timestamp });
    },
    upstreams: {
      getById: async () => ({ ...record({ state }), version: currentVersion }),
      saveState: async (_id, mutate) => { state = mutate(state, currentVersion); },
    },
  };
  return {
    repo,
    read: () => readExperientialLabsUpstreamState(state),
    metrics,
    bumpVersion: (next: number) => { currentVersion = next; },
  };
};

test('reads credits and key usage together with bearer auth and records the daily allowance metric', async () => {
  const repo = setupRepo();
  const { config } = assertExperientialLabsUpstreamRecord(record());
  const paths: string[] = [];
  await withMockedFetch(request => {
    paths.push(new URL(request.url).pathname);
    expect(request.headers.get('authorization')).toBe('Bearer xpl_test_key');
    return Response.json(request.url.endsWith('/api/v1/credits') ? credits : key);
  }, async () => {
    const observation = await refreshExperientialLabsUsageProbe('up_exp', config, testFetcher, repo.repo);
    expect(observation.data).toEqual({ credits, key });
    expect(paths.sort()).toEqual(['/api/v1/credits', '/api/v1/key']);
    expect(repo.read().usageProbe).toEqual({ attemptedAt: expect.any(Number), observation, error: null });
    expect(repo.metrics).toEqual([{
      name: 'quota.used_percent',
      labels: { window: 'day' },
      value: (150 / 700) * 100,
      timestamp: observation.fetchedAt,
    }]);
  });
});

test('a failed key read keeps the prior observation and records the error', async () => {
  const repo = setupRepo();
  const { config } = assertExperientialLabsUpstreamRecord(record());
  await withMockedFetch(request => Response.json(request.url.endsWith('/api/v1/credits') ? credits : key), async () => {
    await refreshExperientialLabsUsageProbe('up_exp', config, testFetcher, repo.repo);
  });
  const before = repo.read();
  await withMockedFetch(request => request.url.endsWith('/api/v1/credits')
    ? Response.json(credits)
    : new Response('invalid key', { status: 401 }), async () => {
    await expect(refreshExperientialLabsUsageProbe('up_exp', config, testFetcher, repo.repo)).rejects.toThrow(/401/);
  });
  const after = repo.read();
  expect(after.usageProbe?.observation).toEqual(before.usageProbe?.observation);
  expect(after.usageProbe?.error).toContain('401');
  expect(repo.metrics).toHaveLength(1);
});

test('scheduled refresh respects disabled/interval and persists a fresh observation', async () => {
  const repo = setupRepo();
  let calls = 0;
  const fetcher = async (url: string) => {
    calls++;
    return Response.json(url.endsWith('/api/v1/credits') ? credits : key);
  };
  await runExperientialLabsScheduledTask(record({ enabled: false }), { fetcher: async () => fetcher, repo: repo.repo });
  await runExperientialLabsScheduledTask(record({ usageRefreshIntervalMinutes: 0 }), { fetcher: async () => fetcher, repo: repo.repo });
  expect(calls).toBe(0);
  await runExperientialLabsScheduledTask(record(), { fetcher: async () => fetcher, repo: repo.repo });
  expect(calls).toBe(2);
  expect(repo.read().usageProbe?.observation?.data).toEqual({ credits, key });
});
