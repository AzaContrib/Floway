import { expect, test } from 'vitest';

import { opencodeControlPlaneRegistration } from '../src/index.ts';
import { getRepo } from '@floway-dev/gateway-repo';
import { saveUpstreamForTest } from '@floway-dev/gateway-repo/testing';
import { MOCKED_FETCH_EGRESS, setupAppTest } from '@floway-dev/gateway-runtime/testing';
import { withMockedFetch } from '@floway-dev/test-utils';
import type { UpstreamRecord } from '@floway-dev/upstream';
import type { BlueprintUpstreamRecordBase, SerializedUpstreamRecordBase } from '@floway-dev/upstream-control-plane';
import { createVendorControlPlaneRouteTestApp } from '@floway-dev/upstream-control-plane/testing';

const config = { baseUrl: 'https://opencode.ai/zen/go', apiKey: 'oc_sk_test' } as const;

const usageBody = {
  usage: {
    rolling: { status: 'ok', percent: 1, resetsAt: '2026-12-09T12:13:43.000Z' },
    weekly: { status: 'ok', percent: 2, resetsAt: '2026-12-14T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 0, resetsAt: '2027-01-09T00:00:18.000Z' },
  },
};

const authed = (session: string, body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'x-floway-session': session, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const opencodeRecord = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord => ({
  id: 'up_opencode',
  kind: 'opencode',
  config,
  state: null,
  name: 'OpenCode',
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

const serializeBase = (record: UpstreamRecord): SerializedUpstreamRecordBase => ({
  id: record.id,
  name: record.name,
  enabled: record.enabled,
  usage_refresh_interval_minutes: record.usageRefreshIntervalMinutes,
  sort_order: record.sortOrder,
  created_at: record.createdAt,
  updated_at: record.updatedAt,
  option_overrides: record.optionOverrides,
  option_defaults: opencodeControlPlaneRegistration.runtime.defaultOptions,
  model_filter_mode: record.modelFilterMode,
  disabled_public_model_ids: [...record.disabledPublicModelIds],
  enabled_public_model_ids: [...record.enabledPublicModelIds],
  proxy_fallback_list: [...record.proxyFallbackList],
  model_prefix: record.modelPrefix,
  hue: record.hue,
});

const draft = () => {
  const { hue: _hue, ...base }: BlueprintUpstreamRecordBase & { hue: number } = serializeBase(opencodeRecord({ id: '', name: '' }));
  return {
    ...opencodeControlPlaneRegistration.serializeBlueprint(base),
    config,
    proxy_fallback_list: MOCKED_FETCH_EGRESS,
  };
};

const fullEnvelope = (record: UpstreamRecord) =>
  opencodeControlPlaneRegistration.serializeFull(serializeBase(record), record, []);

const fullUpstreamActionError = async (subject: { isAdmin: boolean }, upstreamId: string) => {
  if (upstreamId === '') {
    return subject.isAdmin ? null : { status: 403 as const, error: 'Creating upstream credentials requires administrator privileges' };
  }
  const existing = await getRepo().upstreams.getById(upstreamId);
  if (existing === null) return { status: 404 as const, error: 'Upstream not found' };
  return subject.isAdmin ? null : { status: 403 as const, error: 'Full upstream access required' };
};

const createApp = () =>
  createVendorControlPlaneRouteTestApp(opencodeControlPlaneRegistration, { fullUpstreamActionError });

test('serialization redacts the API key, keeps it only in the full form, and blueprints a blank draft', () => {
  const record = opencodeRecord();
  expect(opencodeControlPlaneRegistration.serializeRedacted(serializeBase(record), record, [])).toMatchObject({
    kind: 'opencode',
    config: { baseUrl: 'https://opencode.ai/zen/go', apiKeySet: true },
  });
  expect(fullEnvelope(record)).toMatchObject({ kind: 'opencode', config });
  const { hue: _hue, ...base }: BlueprintUpstreamRecordBase & { hue: number } = serializeBase(opencodeRecord({ id: '', name: '' }));
  expect(opencodeControlPlaneRegistration.serializeBlueprint(base)).toMatchObject({
    kind: 'opencode',
    config: { baseUrl: 'https://opencode.ai/zen/go', apiKey: '' },
    state: { quota: null },
  });
});

test('draft quota probe reads usage without persisting a record', async () => {
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const before = await repo.upstreams.list();

  await withMockedFetch(() => Response.json(usageBody), async () => {
    const response = await app.request('/api/upstreams/opencode/probe', authed(adminSession, { record: draft() }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.patch.state.quota.data.rolling).toEqual({
      status: 'ok',
      usedPercent: 1,
      remainingPercent: 99,
      resetsAt: '2026-12-09T12:13:43.000Z',
    });
    expect(JSON.stringify(body)).not.toContain(config.apiKey);
  });

  expect(await repo.upstreams.list()).toEqual(before);
});

test('saved quota probe persists the usage snapshot', async () => {
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const record = opencodeRecord();
  await saveUpstreamForTest(repo.upstreams, record);

  await withMockedFetch(() => Response.json(usageBody), async () => {
    const response = await app.request('/api/upstreams/opencode/probe', authed(adminSession, { record: fullEnvelope(record) }));
    expect(response.status).toBe(200);
  });

  const saved = (await repo.upstreams.getById(record.id))!;
  expect(saved.state).toMatchObject({ quota: { data: { rolling: { usedPercent: 1 } } } });
});
