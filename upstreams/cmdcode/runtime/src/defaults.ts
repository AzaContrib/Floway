import type { UpstreamOptionDefaults } from '@floway-dev/upstream';

// Exhaustive option defaults for Command Code upstreams.
//
// Command Code's wire is the CLI's own `/v1/generate` body, translated from
// Anthropic Messages: hosted-tool options stay native (the gateway forwards
// caller tool declarations instead of synthesizing shim calls), compaction
// stays shimmed (Anthropic Messages has no `/responses/compact` concept),
// and mid-conversation system content is kept as written.
export const CMDCODE_DEFAULT_OPTIONS: UpstreamOptionDefaults = {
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
