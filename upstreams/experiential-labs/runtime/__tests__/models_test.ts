import { afterEach, describe, expect, test, vi } from 'vitest';

import { experientialLabsUpstreamRegistration } from '../src/registration.ts';
import { priceRequest } from '@floway-dev/pricing';
import { testFetcher, withMockedFetch } from '@floway-dev/test-utils';
import { UpstreamModelsUnavailableError, type UpstreamRecord } from '@floway-dev/upstream';
import { stubUpstreamRuntimeRepo } from '@floway-dev/upstream/testing';

const record = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord => ({
  id: 'up_exp',
  kind: 'experiential-labs',
  name: 'Experiential Labs',
  enabled: true,
  usageRefreshIntervalMinutes: 0,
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

const rates = {
  input_nano_usd_per_million_tokens: 225_000_000,
  cached_input_nano_usd_per_million_tokens: 22_500_000,
  cache_creation_input_nano_usd_per_million_tokens: 225_000_000,
  cache_creation_1h_input_nano_usd_per_million_tokens: 450_000_000,
  output_nano_usd_per_million_tokens: 900_000_000,
  cache_creation_12h_input_nano_usd_per_million_tokens: null,
  reasoning_nano_usd_per_million_tokens: null,
  image_input_nano_usd_per_million_tokens: null,
  image_output_nano_usd_per_million_tokens: null,
};

const richModel = (overrides: Record<string, unknown> = {}) => ({
  id: 'deepseek-v4.1-flash-1214-uncensored',
  object: 'model',
  created: 0,
  owned_by: 'exp',
  context_window_tokens: 1_048_576,
  maximum_output_tokens: 393_216,
  supports_tools: true,
  supports_completions: true,
  supports_reasoning: true,
  supported_reasoning_efforts: ['none', 'low', 'high', 'max'],
  reasoning_effort: 'high',
  input_modalities: ['text', 'image'],
  supports_image_input: true,
  supports_audio_input: false,
  chat_max_tokens_field: 'max_tokens',
  pricing: {
    ...rates,
    priority: {
      ...rates,
      input_nano_usd_per_million_tokens: 450_000_000,
      cached_input_nano_usd_per_million_tokens: 45_000_000,
      output_nano_usd_per_million_tokens: 1_800_000_000,
    },
    flex: null,
    long_context: {
      ...rates,
      input_threshold_tokens: 100_001,
      input_nano_usd_per_million_tokens: 675_000_000,
      output_nano_usd_per_million_tokens: 2_700_000_000,
    },
  },
  ...overrides,
});

afterEach(() => { vi.restoreAllMocks(); });

describe('Experiential Labs catalog', () => {
  test('projects chat metadata, pricing and optional lanes from /v1/models', async () => {
    await withMockedFetch(request => {
      expect(request.url).toBe('https://api.experientiallabs.ai/v1/models');
      expect(request.method).toBe('GET');
      expect(request.headers.get('authorization')).toBe('Bearer xpl_test_key');
      return Response.json({
        object: 'list',
        data: [
          richModel(),
          { id: 'claude-fable-5', object: 'model', created: 0, owned_by: 'exp' },
          { id: 'gpt-image-1', object: 'model', created: 0, owned_by: 'exp' },
          { id: 'text-embedding-3-large', object: 'model', created: 0, owned_by: 'exp' },
          richModel({ id: 'clef', supports_completions: false }),
        ],
      });
    }, async () => {
      const models = await experientialLabsUpstreamRegistration.getModels(record(), {
        fetcher: testFetcher,
        repo: stubUpstreamRuntimeRepo(),
      });
      expect(models.map(model => model.id)).toEqual(['deepseek-v4.1-flash-1214-uncensored', 'claude-fable-5']);
      const rich = models[0]!;
      expect(rich).toMatchObject({
        id: 'deepseek-v4.1-flash-1214-uncensored',
        upstreamModelId: 'deepseek-v4.1-flash-1214-uncensored',
        owned_by: 'exp',
        kind: 'chat',
        limits: { max_context_window_tokens: 1_048_576, max_output_tokens: 393_216 },
        endpoints: { openaiChatCompletions: {}, openaiResponses: {}, anthropicMessages: {}, geminiGenerateContent: {} },
        chat: {
          modalities: { input: ['text', 'image'], output: ['text'] },
          reasoning: { effort: { supported: ['none', 'low', 'high', 'max'], default: 'high' } },
        },
        upstreamData: { chatMaxTokensField: 'max_tokens' },
      });
      expect(rich.options.openaiResponsesWebSearch).toBe('native');
      expect(rich.options.openaiChatCompletionsCustomTools).toBe('native');
      expect(models[1]).toMatchObject({
        id: 'claude-fable-5',
        upstreamModelId: 'claude-fable-5',
        kind: 'chat',
        limits: {},
        endpoints: { openaiChatCompletions: {}, openaiResponses: {}, anthropicMessages: {}, geminiGenerateContent: {} },
      });
      expect(models[1]!.chat).toBeUndefined();

      const pricing = rich.pricing!;
      expect(priceRequest(pricing, {}).rates).toEqual({
        input_tokens: '0.000000225',
        input_cache_read_tokens: '0.0000000225',
        input_cache_write_tokens: '0.000000225',
        input_cache_write_1h_tokens: '0.00000045',
        output_tokens: '0.0000009',
      });
      expect(priceRequest(pricing, { serviceTier: 'priority' }).rates?.input_tokens).toBe('0.00000045');
      expect(priceRequest(pricing, { inputTokens: 100_001 }).rates?.input_tokens).toBe('0.000000675');
      expect(priceRequest(pricing, { inputTokens: 100_000 }).rates?.input_tokens).toBe('0.000000225');
    });
  });

  test('preserves catalog HTTP failures and operator option overrides', async () => {
    await withMockedFetch(() => new Response('invalid key', { status: 401, headers: { 'x-upstream': 'exp' } }), async () => {
      try {
        await experientialLabsUpstreamRegistration.getModels(record(), { fetcher: testFetcher, repo: stubUpstreamRuntimeRepo() });
        throw new Error('Expected catalog failure');
      } catch (error) {
        expect(error).toBeInstanceOf(UpstreamModelsUnavailableError);
        expect((error as UpstreamModelsUnavailableError).httpResponse).toMatchObject({ status: 401, body: 'invalid key' });
      }
    });

    await withMockedFetch(() => Response.json({ data: [richModel()] }), async () => {
      const models = await experientialLabsUpstreamRegistration.getModels(record({ optionOverrides: { openaiResponsesWebSearch: 'shim' } }), {
        fetcher: testFetcher,
        repo: stubUpstreamRuntimeRepo(),
      });
      expect(models[0]!.options.openaiResponsesWebSearch).toBe('shim');
    });
  });

  test('omits malformed price tiers without dropping base pricing or the model', async () => {
    const broken = richModel({
      id: 'broken-pricing',
      pricing: {
        ...rates,
        priority: { input_nano_usd_per_million_tokens: 450_000_000 },
      },
    });
    await withMockedFetch(() => Response.json({ data: [broken] }), async () => {
      const models = await experientialLabsUpstreamRegistration.getModels(record(), {
        fetcher: testFetcher,
        repo: stubUpstreamRuntimeRepo(),
      });
      expect(models).toHaveLength(1);
      expect(priceRequest(models[0]!.pricing!, {}).rates?.input_tokens).toBe('0.000000225');
      expect(priceRequest(models[0]!.pricing!, { serviceTier: 'priority' }).selector).toEqual({});
    });
  });
});
