import type { UpstreamOptionDefaults } from '@floway-dev/upstream';

// Exhaustive option defaults for OpenCode upstreams.
//
// OpenCode is consumed through its OpenAI Chat Completions shim; the upstream
// performs any protocol translation itself, so hosted-tool options stay
// native and no vendor rewrite applies. Compaction stays shimmed because
// Chat Completions has no `/responses/compact` concept.
export const OPENCODE_DEFAULT_OPTIONS: UpstreamOptionDefaults = {
  vendorDialect: 'standard',
  streamItemSerialization: 'auto',
  usageCachedTokensAccounting: 'auto',
  stripPromptCacheKey: false,
  instructionRole: 'preserve',
  inlineSystem: 'keep',
  disableReasoningOnForcedToolChoice: false,
  emptyToolsToolChoiceNone: false,
  openaiChatCompletionsCustomTools: 'native',
  openaiResponsesCompaction: 'shim',
  openaiResponsesWebSearch: 'native',
  openaiResponsesImageGeneration: 'native',
  openaiResponsesCollaboration: 'shim',
  openaiResponsesCustomTools: 'native',
  openaiResponsesAgentMessages: 'native',
  openaiResponsesStandaloneToolOutput: 'native',
  openaiResponsesNullUnresolvedFunctionCallNamespace: true,
  openaiResponsesStore: 'preserve',
  anthropicMessagesWebSearch: 'native',
  anthropicMessagesStripBillingAttribution: false,
};
