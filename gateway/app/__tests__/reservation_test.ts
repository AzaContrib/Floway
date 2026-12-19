import { expect, test } from 'vitest';

import { requestApp, setupAppTest } from './test-utils/app.ts';
import { saveUpstreamForTest } from '@floway-dev/gateway-repo/testing';
import type { UpstreamRecord } from '@floway-dev/upstream';

test('ChatGPT reservations survive real upstream PATCH and reject invalid settings without changing credentials', async () => {
  const { repo, adminSession } = await setupAppTest({ upstream: null });
  const account = { email: null, chatgptAccountId: 'account', chatgptUserId: null, planType: null };
  const state = {
    accounts: [{
      chatgptAccountId: 'account', refresh_token: 'test-refresh', state: 'active',
      state_updated_at: '2026-01-01T00:00:00.000Z', openaiDeviceId: '11111111-2222-4333-8444-555555555555',
      accessToken: null, quotaSnapshot: null,
    }],
  };
  const record: UpstreamRecord = {
    id: 'up_chatgpt_reserve', kind: 'chatgpt', name: 'ChatGPT', enabled: false,
    usageRefreshIntervalMinutes: 0, sortOrder: 0, createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', config: { accounts: [account] }, state,
    optionOverrides: {}, modelFilterMode: 'blacklist', disabledPublicModelIds: [], enabledPublicModelIds: [],
    proxyFallbackList: [], modelPrefix: null, hue: 210,
  };
  await saveUpstreamForTest(repo.upstreams, record);
  const patch = (capacityReservations: unknown) => requestApp(`/api/upstreams/${record.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-floway-session': adminSession },
    body: JSON.stringify({ config: { capacityReservations } }),
  });
  const reservations = { premium: { primary: 10, secondary: 20 } };
  const response = await patch(reservations);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ config: { accounts: [account], capacityReservations: reservations } });
  expect(await repo.upstreams.getById(record.id)).toMatchObject({ config: { accounts: [account], capacityReservations: reservations }, state });

  const invalid = await patch({ premium: { primary: 101 } });
  expect(invalid.status).toBe(400);
  expect(await repo.upstreams.getById(record.id)).toMatchObject({ config: { capacityReservations: reservations }, state });

  expect((await patch({})).status).toBe(200);
  expect(await repo.upstreams.getById(record.id)).toMatchObject({ config: { capacityReservations: {} }, state });
});
