import { expect, test, vi } from 'vitest';

import { cmdcodeControlPlaneRegistration } from '../src/index.ts';
import { getRepo } from '@floway-dev/gateway-repo';
import { saveUpstreamForTest } from '@floway-dev/gateway-repo/testing';
import { MOCKED_FETCH_EGRESS, setupAppTest } from '@floway-dev/gateway-runtime/testing';
import { withMockedFetch } from '@floway-dev/test-utils';
import type { UpstreamRecord } from '@floway-dev/upstream';
import type { BlueprintUpstreamRecordBase, SerializedUpstreamRecordBase } from '@floway-dev/upstream-control-plane';
import { createVendorControlPlaneRouteTestApp } from '@floway-dev/upstream-control-plane/testing';

const config = { baseUrl: 'https://api.commandcode.ai', apiKey: 'cc-test-key', zdr: false, cliVersion: '1.96.2' } as const;

const authed = (session: string, body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'x-floway-session': session, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const cmdcodeRecord = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord => ({
  id: 'up_cmdcode',
  kind: 'cmdcode',
  config,
  state: null,
  name: 'Command Code',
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
  option_defaults: cmdcodeControlPlaneRegistration.runtime.defaultOptions,
  model_filter_mode: record.modelFilterMode,
  disabled_public_model_ids: [...record.disabledPublicModelIds],
  enabled_public_model_ids: [...record.enabledPublicModelIds],
  proxy_fallback_list: [...record.proxyFallbackList],
  model_prefix: record.modelPrefix,
  hue: record.hue,
});

const draft = () => {
  const { hue: _hue, ...base }: BlueprintUpstreamRecordBase & { hue: number } = serializeBase(cmdcodeRecord({ id: '', name: '' }));
  return {
    ...cmdcodeControlPlaneRegistration.serializeBlueprint(base),
    config,
    proxy_fallback_list: MOCKED_FETCH_EGRESS,
  };
};

const fullEnvelope = (record: UpstreamRecord) =>
  cmdcodeControlPlaneRegistration.serializeFull(serializeBase(record), record, []);

const fullUpstreamActionError = async (subject: { isAdmin: boolean }, upstreamId: string) => {
  if (upstreamId === '') {
    return subject.isAdmin ? null : { status: 403 as const, error: 'Creating upstream credentials requires administrator privileges' };
  }
  const existing = await getRepo().upstreams.getById(upstreamId);
  if (existing === null) return { status: 404 as const, error: 'Upstream not found' };
  return subject.isAdmin ? null : { status: 403 as const, error: 'Full upstream access required' };
};

const createApp = () =>
  createVendorControlPlaneRouteTestApp(cmdcodeControlPlaneRegistration, { fullUpstreamActionError });

const mockCmdcodeApi = (request: Request): Response => {
  const url = new URL(request.url);
  const route = `${url.pathname}${url.search}`;
  if (route === '/v1/whoami?limits=1') {
    return Response.json({ org: { id: 'org_1', name: 'Ada', email: 'ada@example.com', plan: 'pro' } });
  }
  if (route === '/v1/billing/credits?orgId=org_1') {
    return Response.json({
      credits: { monthlyCredits: 30, purchasedCredits: 5, freeCredits: 0, belowThreshold: false },
      windowLimits: { limited: false, fiveHour: { used: 1, cap: 10, resetAt: '2030-01-01T00:00:00Z' } },
    });
  }
  if (route === '/v1/billing/subscriptions?orgId=org_1') {
    return Response.json({ data: { planId: 'individual-pro', status: 'active' } });
  }
  if (route === '/v1/usage/summary?orgId=org_1') {
    return Response.json({ totalCredits: 3 });
  }
  return new Response('not found', { status: 404 });
};

test('serialization redacts the API key, keeps it only in the full form, and blueprints a blank draft', () => {
  const record = cmdcodeRecord();
  expect(cmdcodeControlPlaneRegistration.serializeRedacted(serializeBase(record), record, [])).toMatchObject({
    kind: 'cmdcode',
    config: { baseUrl: 'https://api.commandcode.ai', apiKeySet: true, zdr: false, cliVersion: '1.96.2' },
  });
  expect(cmdcodeControlPlaneRegistration.serializeRedacted(serializeBase(record), record, [])).not.toHaveProperty('apiKey');
  expect(fullEnvelope(record)).toMatchObject({ kind: 'cmdcode', config });
  const { hue: _hue, ...base }: BlueprintUpstreamRecordBase & { hue: number } = serializeBase(cmdcodeRecord({ id: '', name: '' }));
  expect(cmdcodeControlPlaneRegistration.serializeBlueprint(base)).toMatchObject({
    kind: 'cmdcode',
    config: { baseUrl: 'https://api.commandcode.ai', apiKey: '', zdr: false, cliVersion: '1.96.2' },
    state: { account: null, quota: null },
  });
});

test('draft quota probe reads identity and billing without persisting a record', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const before = await repo.upstreams.list();

  await withMockedFetch(mockCmdcodeApi, async () => {
    const response = await app.request('/api/upstreams/cmdcode/probe', authed(adminSession, { record: draft() }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.patch.state.account).toMatchObject({ name: 'Ada', email: 'ada@example.com', plan: 'pro' });
    expect(body.patch.state.quota.data.purchasedCredits).toBe(5);
    expect(JSON.stringify(body)).not.toContain(config.apiKey);
  });

  expect(await repo.upstreams.list()).toEqual(before);
});

test('saved quota probe persists the account snapshot', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { adminSession, repo } = await setupAppTest({ upstream: null });
  const app = createApp();
  const record = cmdcodeRecord();
  await saveUpstreamForTest(repo.upstreams, record);

  await withMockedFetch(mockCmdcodeApi, async () => {
    const response = await app.request('/api/upstreams/cmdcode/probe', authed(adminSession, { record: fullEnvelope(record) }));
    expect(response.status).toBe(200);
  });

  const saved = (await repo.upstreams.getById(record.id))!;
  expect(saved.state).toMatchObject({
    account: { name: 'Ada', email: 'ada@example.com', plan: 'pro' },
    quota: { data: { purchasedCredits: 5 } },
  });
});
