import {
  parseExperientialLabsConfigFromSnapshot,
  type ExperientialLabsUpstreamConfig,
} from '../config.ts';
import {
  EXPERIENTIAL_LABS_ANTHROPIC_VERSION,
  EXPERIENTIAL_LABS_CHAT_COMPLETIONS_PATH,
  EXPERIENTIAL_LABS_GEMINI_MODELS_PATH,
  EXPERIENTIAL_LABS_MESSAGES_COUNT_TOKENS_PATH,
  EXPERIENTIAL_LABS_MESSAGES_PATH,
  EXPERIENTIAL_LABS_RESPONSES_PATH,
} from '../constants.ts';
import { experientialLabsUrl } from '../fetch.ts';
import type { ExperientialLabsModelData } from '../models.ts';
import { experientialLabsArmProbesStage } from './stages/arm-probes.ts';
import { experientialLabsRejectOpenAIResponsesCompactStage } from './stages/reject-compact.ts';
import { compose, secret, type HttpHeaders } from '@floway-dev/pipeline';
import type { TextValue } from '@floway-dev/protocols/common';
import type { OpenAIChatCompletionsPayloadEx } from '@floway-dev/protocols/openai-chat-completions';
import {
  attachAnthropicBetaHeaderStage,
  createBuildHttpRequestStage,
  createDecodeOpenAIResponsesStage,
  createDecodeProtocolResponseStage,
  OPERATION_RESPONSE,
  PROTOCOL_OPS,
  protocolOpSpaces,
  readHttpResponseStage,
  sendHttpStage,
  UPSTREAM_ANTHROPIC_REQUEST,
  UPSTREAM_OPENAI_RESPONSES_REQUEST,
  UPSTREAM_REQUEST,
  upstreamSpace,
  type BuildHttpRequestInput,
  type OutboundHttpRequest,
  type ProtocolOp,
  type UpstreamModel,
  type UpstreamPipelineMap,
} from '@floway-dev/upstream';

const jsonHeaders = (
  config: ExperientialLabsUpstreamConfig,
  extra: HttpHeaders = [],
): HttpHeaders => [
  ['authorization', secret(`Bearer ${config.apiKey}`)],
  ['content-type', 'application/json'],
  ...extra,
];

const anthropicHeaders = (config: ExperientialLabsUpstreamConfig): HttpHeaders =>
  jsonHeaders(config, [['anthropic-version', EXPERIENTIAL_LABS_ANTHROPIC_VERSION]]);

const buildExperientialLabsHttpRequest = <Op extends ProtocolOp>(
  op: Op,
  build: (input: BuildHttpRequestInput<Op>, config: ExperientialLabsUpstreamConfig) => OutboundHttpRequest,
) =>
  createBuildHttpRequestStage(op, {
    name: `experiential-labs:${PROTOCOL_OPS[op].slug}:build-http-request`,
    build: input => build(input, parseExperientialLabsConfigFromSnapshot(input.upstream)),
  });

const renameChatCompletionsOutputCap = <TText extends TextValue>(
  payload: OpenAIChatCompletionsPayloadEx<TText>,
  model: UpstreamModel,
): OpenAIChatCompletionsPayloadEx<TText> => {
  const field = (model.upstreamData as ExperientialLabsModelData | undefined)?.chatMaxTokensField;
  if (field === 'max_tokens') {
    const cap = payload.max_completion_tokens;
    if (cap !== undefined && payload.max_tokens === undefined) {
      const { max_completion_tokens: _modern, ...rest } = payload;
      return { ...rest, max_tokens: cap };
    }
  } else if (field === 'max_completion_tokens') {
    const cap = payload.max_tokens;
    if (cap !== undefined && payload.max_completion_tokens === undefined) {
      const { max_tokens: _legacy, ...rest } = payload;
      return { ...rest, max_completion_tokens: cap };
    }
  }
  return payload;
};

const geminiModelPath = (model: UpstreamModel, action: 'streamGenerateContent' | 'countTokens'): string => {
  const suffix = action === 'streamGenerateContent' ? '?alt=sse' : '';
  return `${EXPERIENTIAL_LABS_GEMINI_MODELS_PATH}/${encodeURIComponent(model.upstreamModelId)}:${action}${suffix}`;
};

// Experiential Labs exposes standard Chat Completions, Responses, Messages,
// count-tokens and Gemini endpoints directly; requests keep their protocol
// shape and only the credential, model id and streaming flag are provided.
// https://docs.experientiallabs.ai/docs/chat-completions
// https://docs.experientiallabs.ai/docs/responses
// https://docs.experientiallabs.ai/docs/anthropic-messages
// https://docs.experientiallabs.ai/docs/gemini
export const experientialLabsPipelines = {
  openaiChatCompletions: compose({
    name: `experiential-labs:${PROTOCOL_OPS.openaiChatCompletions.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiChatCompletions],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildExperientialLabsHttpRequest('openaiChatCompletions', ({ model, payload }, config) => ({
        url: experientialLabsUrl(EXPERIENTIAL_LABS_CHAT_COMPLETIONS_PATH),
        method: 'POST',
        headers: jsonHeaders(config),
        body: {
          kind: 'json',
          value: {
            ...renameChatCompletionsOutputCap(payload, model),
            model: model.upstreamModelId,
            stream: true,
          },
        },
      })),
      createDecodeProtocolResponseStage('openaiChatCompletions'),
      experientialLabsArmProbesStage,
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  openaiResponses: compose({
    name: `experiential-labs:${PROTOCOL_OPS.openaiResponses.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiResponses],
    request: UPSTREAM_OPENAI_RESPONSES_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      experientialLabsRejectOpenAIResponsesCompactStage,
      buildExperientialLabsHttpRequest('openaiResponses', ({ model, payload }, config) => ({
        url: experientialLabsUrl(EXPERIENTIAL_LABS_RESPONSES_PATH),
        method: 'POST',
        headers: jsonHeaders(config),
        body: {
          kind: 'json',
          value: { ...payload, model: model.upstreamModelId, stream: true },
        },
      })),
      createDecodeOpenAIResponsesStage(),
      experientialLabsArmProbesStage,
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  anthropicMessages: compose({
    name: `experiential-labs:${PROTOCOL_OPS.anthropicMessages.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.anthropicMessages],
    request: UPSTREAM_ANTHROPIC_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildExperientialLabsHttpRequest('anthropicMessages', ({ model, payload }, config) => ({
        url: experientialLabsUrl(EXPERIENTIAL_LABS_MESSAGES_PATH),
        method: 'POST',
        headers: anthropicHeaders(config),
        body: {
          kind: 'json',
          value: { ...payload, model: model.upstreamModelId, stream: true },
        },
      })),
      attachAnthropicBetaHeaderStage,
      createDecodeProtocolResponseStage('anthropicMessages'),
      experientialLabsArmProbesStage,
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  anthropicMessagesCountTokens: compose({
    name: `experiential-labs:${PROTOCOL_OPS.anthropicMessagesCountTokens.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.anthropicMessagesCountTokens],
    request: UPSTREAM_ANTHROPIC_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildExperientialLabsHttpRequest('anthropicMessagesCountTokens', ({ model, payload }, config) => ({
        url: experientialLabsUrl(EXPERIENTIAL_LABS_MESSAGES_COUNT_TOKENS_PATH),
        method: 'POST',
        headers: anthropicHeaders(config),
        body: { kind: 'json', value: { ...payload, model: model.upstreamModelId } },
      })),
      attachAnthropicBetaHeaderStage,
      createDecodeProtocolResponseStage('anthropicMessagesCountTokens'),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  geminiGenerateContent: compose({
    name: `experiential-labs:${PROTOCOL_OPS.geminiGenerateContent.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.geminiGenerateContent],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildExperientialLabsHttpRequest('geminiGenerateContent', ({ model, payload }, config) => ({
        url: experientialLabsUrl(geminiModelPath(model, 'streamGenerateContent')),
        method: 'POST',
        headers: jsonHeaders(config),
        body: { kind: 'json', value: payload },
      })),
      createDecodeProtocolResponseStage('geminiGenerateContent'),
      experientialLabsArmProbesStage,
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  geminiGenerateContentCountTokens: compose({
    name: `experiential-labs:${PROTOCOL_OPS.geminiGenerateContentCountTokens.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.geminiGenerateContentCountTokens],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildExperientialLabsHttpRequest('geminiGenerateContentCountTokens', ({ model, payload }, config) => ({
        url: experientialLabsUrl(geminiModelPath(model, 'countTokens')),
        method: 'POST',
        headers: jsonHeaders(config),
        body: { kind: 'json', value: payload },
      })),
      createDecodeProtocolResponseStage('geminiGenerateContentCountTokens'),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),
} satisfies UpstreamPipelineMap;
