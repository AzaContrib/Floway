import { defineStep, required, type Err } from '@floway-dev/pipeline';
import type { OpenAIErrorBody } from '@floway-dev/protocols/common';
import { protocolError, type OpenAIResponsesAction, type OperationError } from '@floway-dev/upstream';

// Experiential Labs exposes `/v1/responses` but not `/v1/responses/compact`.
// The operator-facing `openaiResponsesCompaction: 'shim'` handles compaction
// natively; a request that still reaches this target with compact is rejected.
// https://docs.experientiallabs.ai/docs/responses
export const experientialLabsRejectOpenAIResponsesCompactStage = defineStep({
  name: 'experiential-labs:openai-responses:reject-compact',
  request: {
    needs: { action: required<OpenAIResponsesAction>() },
  },
  shortCircuit: {
    response: required<Err<OperationError<OpenAIErrorBody>>>(),
  },
  execute: async (req, scope) => {
    if (req.action === 'compact') {
      return {
        response: protocolError<OpenAIErrorBody>(400, {
          error: {
            type: 'invalid_request_error',
            message: "Upstream kind 'experiential-labs' does not support native OpenAI Responses compaction.",
          },
        }),
      };
    }
    return await scope.next(req);
  },
});
