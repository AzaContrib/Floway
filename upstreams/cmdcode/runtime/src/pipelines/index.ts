import { decodeCmdcodeAnthropicMessagesStream } from './lib/decode-stream.ts';
import { cmdcodeBuildHttpRequestStage } from './stages/build-http-request.ts';
import { cmdcodeQuotaBlockStage } from './stages/quota-block.ts';
import { compose } from '@floway-dev/pipeline';
import {
  createDecodeProtocolResponseStage,
  OPERATION_RESPONSE,
  PROTOCOL_OPS,
  protocolOpSpaces,
  readHttpResponseStage,
  sendHttpStage,
  UPSTREAM_ANTHROPIC_REQUEST,
  upstreamSpace,
  type UpstreamPipelineMap,
} from '@floway-dev/upstream';

// Command Code generation speaks only the CLI's `/v1/generate` body, which
// Floway reaches by translating Anthropic Messages; the gateway translates
// whichever source protocol the client used onto this op.
export const cmdcodePipelines = {
  anthropicMessages: compose({
    name: `cmdcode:${PROTOCOL_OPS.anthropicMessages.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.anthropicMessages],
    request: UPSTREAM_ANTHROPIC_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      cmdcodeQuotaBlockStage,
      cmdcodeBuildHttpRequestStage,
      createDecodeProtocolResponseStage('anthropicMessages', {
        name: `cmdcode:${PROTOCOL_OPS.anthropicMessages.slug}:decode-protocol-response`,
        stream: decodeCmdcodeAnthropicMessagesStream,
      }),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),
} satisfies UpstreamPipelineMap;
