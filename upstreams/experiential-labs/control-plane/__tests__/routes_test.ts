import { expect, test } from 'vitest';

import { experientialLabsControlPlaneRegistration } from '../src/index.ts';
import { getRepo } from '@floway-dev/gateway-repo';
import { saveUpstreamForTest } from '@floway-dev/gateway-repo/testing';
import { MOCKED_FETCH_EGRESS, setupAppTest } from '@floway-dev/gateway-runtime/testing';
import { withMockedFetch } from '@floway-dev/test-utils';
import type { UpstreamRecord } from '@floway-dev/upstream';
import type { BlueprintUpstreamRecordBase, SerializedUpstreamRecordBase } from '@floway-dev/upstream-control-plane';
import { createVendorControlPlaneRouteTestApp } from '@floway-dev/upstream-control-plane/testing';

const config = { apiKey: 'xpl_obviously_fake_test_key' } as const;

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

const authed = (session: string, body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'x-floway-session': session, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const record = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord => ({
  id: 'up_exp',
  kind: 'experiential-labs',
  config,
  state: null,
  name: 'Experiential Labs',
  enabled: true,
  usageRefreshIntervalMinutes: 5,
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
  optionOverrides: {},
  modelFilterMode: 'blacklist',
  disabledPublicModelIds: [],
  enabledPublicModelIds: [],
  proxyFallbackList: MOCKED_FETCH_EGRESS,
  modelPrefix: null,
  hue: 210,
  ...overrides,
});

const serializeBase = (item: UpstreamRecord): SerializedUpstreamRecordBase => ({
  id: item.id,
  name: item.name,
  enabled: item.enabled,
  usage_refresh_interval_minutes: item.usageRefreshIntervalMinutes,
  sort_order: item.sortOrder,
  created_at: item.createdAt,
  updated_at: item.updatedAt,
  option_overrides: item.optionOverrides,
  option_defaults: experientialLabsControlPlaneRegistration.runtime.defaultOptions,
  model_filter_mode: item.modelFilterMode,
  disabled_public_model_ids: [...item.disabledPublicModelIds],
  enabled_public_model_ids: [...item.enabledPublicModelIds],
  proxy_fallback_list: [...item.proxyFallbackList],
  model_prefix: item.modelPrefix,
  hue: item.hue,
});

const draft = () => {
  const { hue: _hue, ...base }: BlueprintUpstreamRecordBase & { hue: number } = serializeBase(record({ id: '', name: '' }));
  return {
    ...experientialLabsControlPlaneRegistration.serializeBlueprint(base),
    config,
    proxy_fallback_list: MOCKED_FETCH_EGRESS,
  };
};

const fullEnvelope = (item: UpstreamRecord) =>
  experientialLabsControlPlaneRegistration.serializeFull(serializeBase(item), item, []);

const fullUpstreamActionError = async (subject: { isAdmin: boolean }, upstreamId: string) => {
  if (upstreamId === '') {
    return subject.isAdmin ? null : { status: 403 as const, error: 'Creating upstream credentials requires administrator privileges' };
  }
  const existing = await getRepo().upstreams.getById(upstreamId);
  if (existing === null) return { status: 404 as const, error: 'Upstream not found' };
  return subject.isAdmin ? null : { status: 403 as const, error: 'Full upstream access required' };
};

const createApp = () =>
  createVendorControlPlaneRouteTestApp(experientialLabsControlPlaneRegistration, { fullUpstreamActionError });

test('draft credit and limit reads use both endpoints and do not persist a record', async () => {
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const before = await repo.upstreams.list();
  const paths: string[] = [];
  await withMockedFetch(request => {
    paths.push(new URL(request.url).pathname);
    expect(request.headers.get('authorization')).toBe(`Bearer ${config.apiKey}`);
    return Response.json(request.url.endsWith('/api/v1/credits') ? credits : key);
  }, async () => {
    const response = await app.request('/api/upstreams/experiential-labs/usage', authed(adminSession, { record: draft() }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ observation: { fetchedAt: expect.any(Number), data: { credits, key } } });
    expect(JSON.stringify(body)).not.toContain(config.apiKey);
  });
  expect(paths.sort()).toEqual(['/api/v1/credits', '/api/v1/key']);
  expect(await repo.upstreams.list()).toEqual(before);
});

test('saved usage reads persist observations and serialize a redacted key', async () => {
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const item = record();
  await saveUpstreamForTest(repo.upstreams, item);
  await withMockedFetch(request => Response.json(request.url.endsWith('/api/v1/credits') ? credits : key), async () => {
    const response = await app.request('/api/upstreams/experiential-labs/usage', authed(adminSession, { record: fullEnvelope(item) }));
    expect(response.status).toBe(200);
  });
  const saved = (await repo.upstreams.getById(item.id))!;
  expect(saved.state).toMatchObject({ usageProbe: { observation: { data: { credits, key } }, error: null } });
  expect(experientialLabsControlPlaneRegistration.serializeRedacted(serializeBase(saved), saved, [])).toMatchObject({
    kind: 'experiential-labs',
    config: { apiKeySet: true },
    state: saved.state,
  });
  expect(await repo.upstreamMetrics.listAll()).toHaveLength(1);
});
