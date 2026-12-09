import { describe, expect, it } from 'vitest';

import { OPENCODE_DEFAULT_OPTIONS } from '../src/defaults.ts';
import { fetchOpencodeCatalog, opencodeRawToUpstreamModel } from '../src/models.ts';
import { resolveEffectiveOptions } from '@floway-dev/upstream';

const options = resolveEffectiveOptions(OPENCODE_DEFAULT_OPTIONS, []);

const model = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  object: 'model',
  name: id,
  type: 'chat',
  created: 1,
  owned_by: 'opencode',
  recommended_api: 'chat-completions',
  api: { 'chat-completions': { base_url: 'https://opencode.ai/inference/openai/v1' } },
  modalities: { input: ['text', 'image/png'], output: ['text'] },
  capabilities: { reasoning: { supported: true, effort: ['low', 'high', 'max'] } },
  limit: { context: 1000000, output: 128000 },
  cost: { text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } } },
  ...overrides,
});

describe('OpenCode catalog', () => {
  it('keeps chat models whose native API is messages or responses', async () => {
    const response = new Response(JSON.stringify({
      object: 'list',
      data: [
        model('deepseek-v4.1-flash'),
        model('claude-haiku-5-5', { recommended_api: 'messages', api: { messages: {} } }),
        model('gpt-6-luna', { recommended_api: 'responses', api: { responses: {} } }),
        model('jev-1.14', { recommended_api: 'systemone', api: { systemone: {} } }),
        model('text-embedding-3-small', { type: 'embedding', recommended_api: 'embeddings', api: { embeddings: {} } }),
      ],
    }), { status: 200 });
    const raw = await fetchOpencodeCatalog({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'k' }, async () => response);
    expect(raw.map(item => item.id)).toEqual(['deepseek-v4.1-flash', 'claude-haiku-5-5', 'gpt-6-luna']);
  });

  it('projects capabilities, limits and pricing onto a chat model', async () => {
    const response = new Response(JSON.stringify({ data: [model('deepseek-v4.1-flash')] }), { status: 200 });
    const [raw] = await fetchOpencodeCatalog({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'k' }, async () => response);
    const projected = opencodeRawToUpstreamModel(raw!, options);
    expect(projected.endpoints).toEqual({ openaiChatCompletions: {} });
    expect(projected.limits).toEqual({ max_context_window_tokens: 1000000, max_output_tokens: 128000 });
    expect(projected.chat?.modalities?.input).toEqual(['text', 'image']);
    expect(projected.chat?.reasoning?.effort).toEqual({ supported: ['low', 'high', 'max'], default: 'high' });
    expect(projected.pricing?.entries[0]?.rates).toMatchObject({ input_tokens: expect.any(String), output_tokens: expect.any(String) });
  });
});
