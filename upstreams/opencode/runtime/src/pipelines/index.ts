import { opencodeBuildHttpRequestStage } from './stages/build-http-request.ts';
import { opencodeQuotaBlockStage } from './stages/quota-block.ts';
import { compose } from '@floway-dev/pipeline';
import {
  createDecodeProtocolResponseStage,
  OPERATION_RESPONSE,
  PROTOCOL_OPS,
  protocolOpSpaces,
  readHttpResponseStage,
  sendHttpStage,
  UPSTREAM_REQUEST,
  upstreamSpace,
  type UpstreamPipelineMap,
} from '@floway-dev/upstream';

// OpenCode's Go origin serves every chat model behind its Chat Completions
// shim, so the catalog advertises only that endpoint and the gateway
// translates other source protocols onto it.
export const opencodePipelines = {
  openaiChatCompletions: compose({
    name: `opencode:${PROTOCOL_OPS.openaiChatCompletions.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiChatCompletions],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      opencodeQuotaBlockStage,
      opencodeBuildHttpRequestStage,
      createDecodeProtocolResponseStage('openaiChatCompletions'),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),
} satisfies UpstreamPipelineMap;
