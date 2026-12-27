import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  autoQuotaRefreshCooldownMs,
  autoQuotaRefreshSecondaryCooldownMs,
  CHATGPT_AUTO_QUOTA_REFRESH_PROMPT,
  claimChatGPTAutoQuotaRefresh,
  DEFAULT_CHATGPT_PRIMARY_WINDOW_MS,
  DEFAULT_CHATGPT_SECONDARY_WINDOW_MS,
  getChatGPTAutoQuotaRefreshTriggers,
  selectSmallestChatGPTModel,
  shouldTriggerChatGPTAutoQuotaRefresh,
} from '../src/auto-quota-refresh.ts';
import type { ChatGPTRawModel } from '../src/models.ts';
import { chatgptUpstreamRegistration } from '../src/registration.ts';
import type { ChatGPTQuotaSnapshot } from '../src/state.ts';
import { createUpstreamStateRepoStub } from './upstream-state-repo.ts';
import type { Fetcher } from '@floway-dev/http';
import type { UpstreamRecord } from '@floway-dev/upstream';
import { stubUpstreamRuntimeRepo } from '@floway-dev/upstream/testing';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const ACCESS = { token: 'access', expiresAt: NOW + 86_400_000, refreshedAt: new Date(NOW).toISOString() };

const buildChatGPTRecord = (
  autoQuotaRefresh?: { enabled: boolean; model?: string },
  quotaSnapshot: Record<string, { fetchedAt: number; data: ChatGPTQuotaSnapshot }> | null = null,
  autoQuotaRefreshAt?: number,
): UpstreamRecord => ({
  id: 'chatgpt',
  kind: 'chatgpt',
  name: 'chatgpt',
  enabled: true,
  usageRefreshIntervalMinutes: 5,
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
  optionOverrides: {},
  modelFilterMode: 'blacklist',
  disabledPublicModelIds: [],
  enabledPublicModelIds: [],
  proxyFallbackList: [{ id: 'direct_fetch' }],
  modelPrefix: null,
  hue: 210,
  config: {
    accounts: [{ email: 'test@example.com', chatgptAccountId: 'account', chatgptUserId: null, planType: 'plus' }],
    ...(autoQuotaRefresh === undefined ? {} : { autoQuotaRefresh }),
  },
  state: {
    accounts: [{
      chatgptAccountId: 'account',
      refresh_token: null,
      state: 'active',
      state_updated_at: new Date(NOW).toISOString(),
      openaiDeviceId: '11111111-2222-4333-8444-555555555555',
      accessToken: ACCESS,
      quotaSnapshot,
      ...(autoQuotaRefreshAt === undefined ? {} : { autoQuotaRefreshAt }),
    }],
  },
});

const createStatefulRepo = (initial: UpstreamRecord) => {
  let stored = initial;
  const upstreams = createUpstreamStateRepoStub(
    () => stored,
    state => { stored = { ...stored, state }; },
  );
  return {
    repo: stubUpstreamRuntimeRepo({ upstreams }),
    current: () => stored,
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('shouldTriggerChatGPTAutoQuotaRefresh', () => {
  const base: ChatGPTQuotaSnapshot = { observed_at: new Date(NOW).toISOString(), active_limit: 'codex', primary_window_minutes: 300 };

  test('skips missing snapshot or zero-length primary window', () => {
    expect(shouldTriggerChatGPTAutoQuotaRefresh(undefined, NOW)).toBe(false);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({ ...base, primary_window_minutes: 0, primary_used_percent: 0 }, NOW)).toBe(false);
  });

  test('skips active window with usage remaining in the future', () => {
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 45,
      primary_reset_after_at: new Date(NOW + 3_600_000).toISOString(),
    }, NOW)).toBe(false);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 100,
      primary_reset_after_at: new Date(NOW + 60_000).toISOString(),
    }, NOW)).toBe(false);
  });

  test('triggers on 0% used or expired primary reset', () => {
    expect(shouldTriggerChatGPTAutoQuotaRefresh({ ...base, primary_used_percent: 0 }, NOW)).toBe(true);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 100,
      primary_reset_after_at: new Date(NOW).toISOString(),
    }, NOW)).toBe(true);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 80,
      primary_reset_after_at: new Date(NOW - 1000).toISOString(),
    }, NOW)).toBe(true);
  });

  test('triggers on secondary (weekly) 0% used or expired reset while primary is active', () => {
    expect(getChatGPTAutoQuotaRefreshTriggers({
      ...base,
      primary_used_percent: 45,
      primary_reset_after_at: new Date(NOW + 3_600_000).toISOString(),
      secondary_window_minutes: 10_080,
      secondary_used_percent: 0,
    }, NOW)).toEqual({ primary: false, secondary: true });
    expect(getChatGPTAutoQuotaRefreshTriggers({
      ...base,
      primary_used_percent: 45,
      primary_reset_after_at: new Date(NOW + 3_600_000).toISOString(),
      secondary_window_minutes: 10_080,
      secondary_used_percent: 100,
      secondary_reset_after_at: new Date(NOW).toISOString(),
    }, NOW)).toEqual({ primary: false, secondary: true });
  });

  test('skips when either window is exhausted and not yet reset', () => {
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 0,
      secondary_used_percent: 100,
      secondary_reset_after_at: new Date(NOW + 86_400_000).toISOString(),
    }, NOW)).toBe(false);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 0,
      secondary_used_percent: 100,
    }, NOW)).toBe(false);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 100,
      primary_reset_after_at: new Date(NOW + 60_000).toISOString(),
      secondary_window_minutes: 10_080,
      secondary_used_percent: 0,
    }, NOW)).toBe(false);
    expect(shouldTriggerChatGPTAutoQuotaRefresh({
      ...base,
      primary_used_percent: 0,
      secondary_used_percent: 100,
      secondary_reset_after_at: new Date(NOW - 1000).toISOString(),
    }, NOW)).toBe(true);
  });
});

describe('autoQuotaRefreshCooldownMs', () => {
  test('uses primary and secondary window minutes when positive and falls back to defaults', () => {
    expect(autoQuotaRefreshCooldownMs({ observed_at: '', primary_window_minutes: 180 })).toBe(180 * 60_000);
    expect(autoQuotaRefreshCooldownMs({ observed_at: '', primary_window_minutes: 0 })).toBe(DEFAULT_CHATGPT_PRIMARY_WINDOW_MS);
    expect(autoQuotaRefreshCooldownMs(undefined)).toBe(DEFAULT_CHATGPT_PRIMARY_WINDOW_MS);
    expect(autoQuotaRefreshSecondaryCooldownMs({ observed_at: '', secondary_window_minutes: 10_080 })).toBe(10_080 * 60_000);
    expect(autoQuotaRefreshSecondaryCooldownMs({ observed_at: '', secondary_window_minutes: 0 })).toBe(DEFAULT_CHATGPT_SECONDARY_WINDOW_MS);
    expect(autoQuotaRefreshSecondaryCooldownMs(undefined)).toBe(DEFAULT_CHATGPT_SECONDARY_WINDOW_MS);
  });
});

describe('selectSmallestChatGPTModel', () => {
  test('picks lowest base token cost model over larger priced or unpriced models', () => {
    const models: ChatGPTRawModel[] = [
      { id: 'gpt-6.2-astra', display_name: 'Astra', context_window: 272_000 },
      { id: 'unknown-tiny', display_name: 'Unknown', context_window: 32_000 },
      { id: 'gpt-5.4-mini', display_name: 'Mini', context_window: 128_000 },
      { id: 'gpt-6-luna', display_name: 'Luna', context_window: 272_000 },
    ];
    expect(selectSmallestChatGPTModel(models).id).toBe('gpt-6-luna');
  });

  test('falls back to context window and slug when no model is priced', () => {
    const models: ChatGPTRawModel[] = [
      { id: 'zeta', display_name: 'Z', context_window: 200_000 },
      { id: 'beta', display_name: 'B', context_window: 64_000 },
      { id: 'alpha', display_name: 'A', context_window: 64_000 },
    ];
    expect(selectSmallestChatGPTModel(models).id).toBe('alpha');
  });

  test('throws on empty catalog', () => {
    expect(() => selectSmallestChatGPTModel([])).toThrow(/no models/);
  });
});

describe('claimChatGPTAutoQuotaRefresh', () => {
  test('atomically claims once per cooldown window', async () => {
    const snapshot: ChatGPTQuotaSnapshot = {
      observed_at: new Date(NOW).toISOString(),
      active_limit: 'codex',
      primary_used_percent: 0,
      primary_window_minutes: 300,
    };
    const store = createStatefulRepo(buildChatGPTRecord({ enabled: true }, {
      codex: { fetchedAt: NOW, data: snapshot },
    }));

    const first = await claimChatGPTAutoQuotaRefresh(store.repo.upstreams, 'chatgpt', 'account', new Date(NOW));
    expect(first).toEqual({ claimed: true, openaiDeviceId: '11111111-2222-4333-8444-555555555555' });
    expect(store.current().state).toMatchObject({ accounts: [{ autoQuotaRefreshAt: NOW }] });

    const second = await claimChatGPTAutoQuotaRefresh(store.repo.upstreams, 'chatgpt', 'account', new Date(NOW + 299 * 60_000));
    expect(second).toEqual({ claimed: false });

    const third = await claimChatGPTAutoQuotaRefresh(store.repo.upstreams, 'chatgpt', 'account', new Date(NOW + 300 * 60_000));
    expect(third).toEqual({ claimed: true, openaiDeviceId: '11111111-2222-4333-8444-555555555555' });
  });

  test('tracks primary and secondary cooldowns independently and stamps both when both trigger', async () => {
    const bothIdle: ChatGPTQuotaSnapshot = {
      observed_at: new Date(NOW).toISOString(),
      active_limit: 'codex',
      primary_used_percent: 0,
      primary_window_minutes: 300,
      secondary_used_percent: 0,
      secondary_window_minutes: 10_080,
    };
    const store = createStatefulRepo(buildChatGPTRecord({ enabled: true }, {
      codex: { fetchedAt: NOW, data: bothIdle },
    }));

    expect((await claimChatGPTAutoQuotaRefresh(store.repo.upstreams, 'chatgpt', 'account', new Date(NOW))).claimed).toBe(true);
    expect(store.current().state).toMatchObject({
      accounts: [{ autoQuotaRefreshAt: NOW, autoQuotaRefreshSecondaryAt: NOW }],
    });

    // After 6h, primary cooldown elapsed (secondary still inside 7d cooldown).
    expect((await claimChatGPTAutoQuotaRefresh(store.repo.upstreams, 'chatgpt', 'account', new Date(NOW + 360 * 60_000))).claimed).toBe(true);
    expect(store.current().state).toMatchObject({
      accounts: [{ autoQuotaRefreshAt: NOW + 360 * 60_000, autoQuotaRefreshSecondaryAt: NOW }],
    });

    // When primary is active and only secondary is idle, a weekly ping does not overwrite primary timestamp.
    const secondaryOnlyStore = createStatefulRepo(buildChatGPTRecord({ enabled: true }, {
      codex: {
        fetchedAt: NOW,
        data: {
          observed_at: new Date(NOW).toISOString(),
          active_limit: 'codex',
          primary_used_percent: 50,
          primary_window_minutes: 300,
          primary_reset_after_at: new Date(NOW + 3_600_000).toISOString(),
          secondary_used_percent: 0,
          secondary_window_minutes: 10_080,
        },
      },
    }));
    expect((await claimChatGPTAutoQuotaRefresh(secondaryOnlyStore.repo.upstreams, 'chatgpt', 'account', new Date(NOW))).claimed).toBe(true);
    expect(secondaryOnlyStore.current().state).toMatchObject({
      accounts: [{ autoQuotaRefreshSecondaryAt: NOW }],
    });
    expect((secondaryOnlyStore.current().state as { accounts: Array<{ autoQuotaRefreshAt?: number }> }).accounts[0]?.autoQuotaRefreshAt).toBeUndefined();
    // 30m later: primary is still active, secondary is inside 7d cooldown.
    expect((await claimChatGPTAutoQuotaRefresh(secondaryOnlyStore.repo.upstreams, 'chatgpt', 'account', new Date(NOW + 30 * 60_000))).claimed).toBe(false);
    // 2h later: primary reset passed, so primary triggers independently without resetting secondary cooldown.
    expect((await claimChatGPTAutoQuotaRefresh(secondaryOnlyStore.repo.upstreams, 'chatgpt', 'account', new Date(NOW + 2 * 60 * 60_000))).claimed).toBe(true);
    expect(secondaryOnlyStore.current().state).toMatchObject({
      accounts: [{ autoQuotaRefreshAt: NOW + 2 * 60 * 60_000, autoQuotaRefreshSecondaryAt: NOW }],
    });
  });
});

describe('runScheduledTask auto quota refresh', () => {
  test('fetches catalog, sends minimal prompt to smallest model, records quota, and respects cooldown', async () => {
    const store = createStatefulRepo(buildChatGPTRecord({ enabled: true }));
    const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    const mockFetch = vi.fn<Fetcher>(async (url, init) => {
      const path = new URL(url).pathname;
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
      calls.push({ method, path, ...(body === undefined ? {} : { body }) });

      if (path === '/backend-api/wham/usage') {
        return Response.json({
          plan_type: 'plus',
          rate_limit: { primary_window: { used_percent: 0, limit_window_seconds: 18_000, reset_at: NOW / 1000 + 18_000 } },
        });
      }
      if (path === '/backend-api/codex/models') {
        return Response.json({
          models: [
            { slug: 'gpt-6.2-astra', display_name: 'Astra', context_window: 272_000 },
            {
              slug: 'gpt-6-luna',
              display_name: 'Luna',
              context_window: 272_000,
              supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }],
              use_responses_lite: true,
            },
          ],
        });
      }
      if (path === '/backend-api/codex/responses') {
        expect(new Headers(init.headers).get('x-openai-internal-codex-responses-lite')).toBe('true');
        return new Response('data: [DONE]\n\n', {
          status: 200,
          headers: {
            'content-type': 'text/event-stream',
            'x-codex-active-limit': 'codex',
            'x-codex-primary-used-percent': '1',
            'x-codex-primary-window-minutes': '300',
            'x-codex-primary-reset-at': String(NOW / 1000 + 18_000),
          },
        });
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const options = { fetcher: async () => mockFetch, repo: store.repo };

    await chatgptUpstreamRegistration.runScheduledTask!(store.current(), options);
    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      'GET /backend-api/wham/usage',
      'GET /backend-api/codex/models',
      'POST /backend-api/codex/responses',
    ]);
    const pingBody = calls[2]!.body!;
    expect(pingBody.model).toBe('gpt-6-luna');
    expect(pingBody.reasoning).toEqual({ effort: 'low' });
    expect(pingBody.input).toEqual([{
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: CHATGPT_AUTO_QUOTA_REFRESH_PROMPT }],
    }]);
    expect(store.current().state).toMatchObject({
      accounts: [{
        autoQuotaRefreshAt: NOW,
        quotaSnapshot: {
          codex: { data: { primary_used_percent: 1, primary_window_minutes: 300 } },
        },
      }],
    });

    // Advance past usage refresh interval, still within 5h cooldown: no second ping.
    vi.setSystemTime(NOW + 10 * 60_000);
    await chatgptUpstreamRegistration.runScheduledTask!(store.current(), options);
    expect(calls.filter(c => c.path === '/backend-api/codex/responses')).toHaveLength(1);
  });

  test('uses explicit model override without fetching /codex/models', async () => {
    const store = createStatefulRepo(buildChatGPTRecord({ enabled: true, model: 'custom-mini-model' }));
    const paths: string[] = [];
    const mockFetch = vi.fn<Fetcher>(async (url, init) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path === '/backend-api/wham/usage') {
        return Response.json({
          plan_type: 'plus',
          rate_limit: { primary_window: { used_percent: 0, limit_window_seconds: 18_000, reset_at: NOW / 1000 + 18_000 } },
        });
      }
      if (path === '/backend-api/codex/responses') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(body.model).toBe('custom-mini-model');
        expect(body.reasoning).toBeUndefined();
        return new Response('data: [DONE]\n\n', { status: 200 });
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const options = { fetcher: async () => mockFetch, repo: store.repo };

    await chatgptUpstreamRegistration.runScheduledTask!(store.current(), options);
    expect(paths).toEqual(['/backend-api/wham/usage', '/backend-api/codex/responses']);
  });
});
