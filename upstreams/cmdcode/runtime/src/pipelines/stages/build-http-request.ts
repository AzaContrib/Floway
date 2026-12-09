import { parseCmdcodeConfigFromSnapshot } from '../../config.ts';
import { cmdcodeGenerateUrl, cmdcodeHttpHeaders } from '../../fetch.ts';
import { anthropicMessagesToCmdcode } from '../../request.ts';
import { conversationThreadId, platformName } from '../lib/thread-id.ts';
import { defineStep, optional, required, service, type HttpHeaders } from '@floway-dev/pipeline';
import type { AnthropicMessagesPayload } from '@floway-dev/protocols/anthropic-messages';
import { unspillAllLazyText, type HttpRequestBody, type TextValue } from '@floway-dev/protocols/common';
import type { UpstreamModel, UpstreamServices, UpstreamSnapshot } from '@floway-dev/upstream';

// Translates the inbound Anthropic Messages payload onto the CLI's
// `/v1/generate` body and projects the provider-owned identity headers.
// Caller headers are never forwarded: authorization and CLI identity are
// owned by this upstream.
export const cmdcodeBuildHttpRequestStage = defineStep({
  name: 'cmdcode:anthropic-messages:build-http-request',
  services: service<UpstreamServices>(),
  request: {
    needs: {
      upstream: required<UpstreamSnapshot>(),
      model: required<UpstreamModel>(),
      payload: required<AnthropicMessagesPayload<TextValue>>(),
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
    const config = parseCmdcodeConfigFromSnapshot(req.upstream);
    const upstreamModelId = req.model.upstreamModelId;
    const payload = await unspillAllLazyText(req.payload, scope.services.fileStore) as AnthropicMessagesPayload;
    const threadId = conversationThreadId(req.upstream.id, { ...payload, model: upstreamModelId });
    const wire = anthropicMessagesToCmdcode({
      payload,
      model: upstreamModelId,
      threadId,
      date: new Date().toISOString().slice(0, 10),
      environment: platformName(),
    });
    return await scope.next({
      ...req,
      'outbound.http.url': cmdcodeGenerateUrl(config),
      'outbound.http.method': 'POST',
      'outbound.http.headers': cmdcodeHttpHeaders(config, threadId),
      'outbound.http.body': { kind: 'json', value: wire },
    });
  },
});
