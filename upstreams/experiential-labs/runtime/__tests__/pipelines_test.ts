import { expect, test } from 'vitest';

import { experientialLabsPipelines } from '../src/pipelines/index.ts';
import { isReplayableBody, readReplayableBody } from '@floway-dev/http';
import { getHeader, isSecret, unwrapSecret } from '@floway-dev/pipeline';
import { jsonResponse, runPipeline } from '@floway-dev/test-utils';
import type { HttpCaptureRequest, UpstreamModel } from '@floway-dev/upstream';
import {
  stubUpstreamModel,
  stubUpstreamRuntimeRepo,
  stubUpstreamServices,
  stubUpstreamSnapshot,
} from '@floway-dev/upstream/testing';

const captureRecorder = (captured: HttpCaptureRequest[]) => (request: HttpCaptureRequest) => {
  captured.push(request);
  return {
    recordResponse: () => {},
    recordChunk: () => {},
    finish: () => {},
    cancel: () => {},
    fail: () => {},
  };
};

const model = (overrides: Partial<UpstreamModel> = {}): UpstreamModel =>
  stubUpstreamModel({
    id: 'deepseek-v4.1-flash-1214-uncensored',
    upstreamModelId: 'deepseek-v4.1-flash-1214-uncensored',
    upstreamData: { chatMaxTokensField: 'max_tokens' },
    ...overrides,
  });

test('chat completions keeps the model output-cap field and streams with bearer auth', async () => {
  const captured: HttpCaptureRequest[] = [];
  let body: unknown;
  const services = stubUpstreamServices({
    http: {
      capture: captureRecorder(captured),
      fetcher: () => async (_url, init) => {
        const raw = isReplayableBody(init.body) ? await readReplayableBody(init.body) : (init.body ?? null);
        body = JSON.parse(await new Response(raw).text());
        return jsonResponse({ error: { message: 'stop', type: 'server_error' } }, 500);
      },
    },
    repo: stubUpstreamRuntimeRepo(),
  });
  await runPipeline(
    experientialLabsPipelines.openaiChatCompletions,
    {
      upstream: stubUpstreamSnapshot({ kind: 'experiential-labs', config: { apiKey: 'xpl_key' } }),
      model: model(),
      payload: {
        messages: [{ role: 'user', content: 'hi' }],
        max_completion_tokens: 12,
        stream_options: { include_usage: true },
      },
    },
    services,
  );
  expect(captured).toHaveLength(1);
  expect(captured[0]!.url).toBe('https://api.experientiallabs.ai/v1/chat/completions');
  expect(captured[0]!.method).toBe('POST');
  const auth = captured[0]!.headers.find(([name]) => name === 'authorization')?.[1];
  expect(isSecret(auth)).toBe(true);
  expect(unwrapSecret(auth!)).toBe('Bearer xpl_key');
  expect(getHeader(captured[0]!.headers, 'content-type')).toBe('application/json');
  expect(body).toEqual({
    messages: [{ role: 'user', content: 'hi' }],
    max_tokens: 12,
    stream_options: { include_usage: true },
    model: 'deepseek-v4.1-flash-1214-uncensored',
    stream: true,
  });
});

test('responses rejects compact without network and streams standard generation', async () => {
  const captured: HttpCaptureRequest[] = [];
  let body: unknown;
  const services = stubUpstreamServices({
    http: {
      capture: captureRecorder(captured),
      fetcher: () => async (_url, init) => {
        const raw = isReplayableBody(init.body) ? await readReplayableBody(init.body) : (init.body ?? null);
        body = JSON.parse(await new Response(raw).text());
        return jsonResponse({ error: { message: 'stop', type: 'server_error' } }, 500);
      },
    },
    repo: stubUpstreamRuntimeRepo(),
  });
  const upstream = stubUpstreamSnapshot({ kind: 'experiential-labs', config: { apiKey: 'xpl_key' } });

  const input = [{ type: 'message' as const, role: 'user' as const, content: 'hi' }];
  await runPipeline(
    experientialLabsPipelines.openaiResponses,
    { upstream, model: model(), payload: { input }, action: 'generate' },
    services,
  );
  expect(captured).toHaveLength(1);
  expect(captured[0]!.url).toBe('https://api.experientiallabs.ai/v1/responses');
  expect(body).toEqual({ input, model: 'deepseek-v4.1-flash-1214-uncensored', stream: true });

  await runPipeline(
    experientialLabsPipelines.openaiResponses,
    { upstream, model: model(), payload: { input }, action: 'compact' },
    services,
  );
  expect(captured).toHaveLength(1);
});

test('messages and count tokens send Anthropic version and preserve protocol shape', async () => {
  const captured: HttpCaptureRequest[] = [];
  const bodies: unknown[] = [];
  const services = stubUpstreamServices({
    http: {
      capture: captureRecorder(captured),
      fetcher: () => async (_url, init) => {
        const raw = isReplayableBody(init.body) ? await readReplayableBody(init.body) : (init.body ?? null);
        bodies.push(JSON.parse(await new Response(raw).text()));
        return jsonResponse({ error: { type: 'error', error: { message: 'stop', type: 'api_error' } } }, 500);
      },
    },
    repo: stubUpstreamRuntimeRepo(),
  });
  const upstream = stubUpstreamSnapshot({ kind: 'experiential-labs', config: { apiKey: 'xpl_key' } });

  await runPipeline(
    experientialLabsPipelines.anthropicMessages,
    {
      upstream,
      model: model(),
      payload: { max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] },
      anthropicBeta: ['context-1m'],
    },
    services,
  );
  await runPipeline(
    experientialLabsPipelines.anthropicMessagesCountTokens,
    {
      upstream,
      model: model(),
      payload: { max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] },
      anthropicBeta: [],
    },
    services,
  );
  expect(captured.map(request => request.url)).toEqual([
    'https://api.experientiallabs.ai/v1/messages',
    'https://api.experientiallabs.ai/v1/messages/count_tokens',
  ]);
  expect(getHeader(captured[0]!.headers, 'anthropic-version')).toBe('2023-06-01');
  expect(getHeader(captured[0]!.headers, 'anthropic-beta')).toBe('context-1m');
  expect(bodies[0]).toEqual({ max_tokens: 16, messages: [{ role: 'user', content: 'hi' }], model: 'deepseek-v4.1-flash-1214-uncensored', stream: true });
  expect(bodies[1]).toEqual({ max_tokens: 16, messages: [{ role: 'user', content: 'hi' }], model: 'deepseek-v4.1-flash-1214-uncensored' });
});

test('gemini paths encode the model id and carry the standard payload', async () => {
  const captured: HttpCaptureRequest[] = [];
  const bodies: unknown[] = [];
  const services = stubUpstreamServices({
    http: {
      capture: captureRecorder(captured),
      fetcher: () => async (_url, init) => {
        const raw = isReplayableBody(init.body) ? await readReplayableBody(init.body) : (init.body ?? null);
        bodies.push(JSON.parse(await new Response(raw).text()));
        return jsonResponse({ error: { code: 500, message: 'stop', status: 'INTERNAL' } }, 500);
      },
    },
    repo: stubUpstreamRuntimeRepo(),
  });
  const upstream = stubUpstreamSnapshot({ kind: 'experiential-labs', config: { apiKey: 'xpl_key' } });
  const payload = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };

  await runPipeline(
    experientialLabsPipelines.geminiGenerateContent,
    { upstream, model: model({ upstreamModelId: 'gemini-3-pro' }), payload },
    services,
  );
  await runPipeline(
    experientialLabsPipelines.geminiGenerateContentCountTokens,
    { upstream, model: model({ upstreamModelId: 'gemini-3-pro' }), payload },
    services,
  );
  expect(captured.map(request => request.url)).toEqual([
    'https://api.experientiallabs.ai/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse',
    'https://api.experientiallabs.ai/v1beta/models/gemini-3-pro:countTokens',
  ]);
  expect(bodies).toEqual([payload, payload]);
  expect(isSecret(captured[0]!.headers.find(([name]) => name === 'authorization')?.[1])).toBe(true);
});
