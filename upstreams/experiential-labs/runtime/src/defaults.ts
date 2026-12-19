import type { UpstreamOptionDefaults } from '@floway-dev/upstream';

// Experiential Labs speaks the standard OpenAI, Anthropic and Gemini shapes
// and supports custom tools, web search and stateful Responses natively.
// https://docs.experientiallabs.ai/docs/chat-completions
// https://docs.experientiallabs.ai/docs/responses
// https://docs.experientiallabs.ai/docs/anthropic-messages
// https://docs.experientiallabs.ai/docs/gemini
export const EXPERIENTIAL_LABS_DEFAULT_OPTIONS: UpstreamOptionDefaults = {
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
  openaiResponsesImageGeneration: 'shim',
  openaiResponsesCollaboration: 'shim',
  openaiResponsesCustomTools: 'native',
  openaiResponsesAgentMessages: 'shim',
  openaiResponsesStandaloneToolOutput: 'native',
  openaiResponsesNullUnresolvedFunctionCallNamespace: true,
  openaiResponsesStore: 'preserve',
  anthropicMessagesWebSearch: 'native',
  anthropicMessagesStripBillingAttribution: true,
};
