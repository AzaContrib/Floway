import { parseOpencodeConfigFromSnapshot } from '../../config.ts';
import { opencodeChatCompletionsUrl, opencodeHttpHeaders } from '../../fetch.ts';
import { sessionSeed } from '../lib/session.ts';
import { defineStep, optional, required, service, type HttpHeaders } from '@floway-dev/pipeline';
import { unspillAllLazyText, type HttpRequestBody, type TextValue } from '@floway-dev/protocols/common';
import type { OpenAIChatCompletionsPayloadEx } from '@floway-dev/protocols/openai-chat-completions';
import type { UpstreamModel, UpstreamServices, UpstreamSnapshot } from '@floway-dev/upstream';

// Projects the chat payload onto the Go origin's Chat Completions shim with
// the v2 CLI fingerprint headers. Caller headers are never forwarded:
// authorization and CLI identity are owned by this upstream.
export const opencodeBuildHttpRequestStage = defineStep({
  name: 'opencode:openai-chat-completions:build-http-request',
  services: service<UpstreamServices>(),
  request: {
    needs: {
      upstream: required<UpstreamSnapshot>(),
      model: required<UpstreamModel>(),
      payload: required<OpenAIChatCompletionsPayloadEx<TextValue>>(),
      'outbound.http.headers': optional<HttpHeaders>(),
    },
    provides: {
      'outbound.http.url': required<string>(),
      'outbound.http.method': required<string>(),
      'outbound.http.headers': required<HttpHeaders>(),
      'outbound.http.body': required<HttpRequestBody>(),
    },
  },
  execute: async (req, scope) => {
    const config = parseOpencodeConfigFromSnapshot(req.upstream);
    const upstreamModelId = req.model.upstreamModelId;
    const payload = await unspillAllLazyText(req.payload, scope.services.fileStore) as OpenAIChatCompletionsPayloadEx;
    const seed = sessionSeed(req.upstream.id, upstreamModelId, payload);
    return await scope.next({
      ...req,
      'outbound.http.url': opencodeChatCompletionsUrl(config),
      'outbound.http.method': 'POST',
      'outbound.http.headers': opencodeHttpHeaders(config, seed),
      'outbound.http.body': { kind: 'json', value: { ...payload, model: upstreamModelId, stream: true } },
    });
  },
});
