import type { FlagDefaults } from '@floway-dev/provider';

// Exhaustive flag defaults for Command Code upstreams.
//
// Command Code is a subscription generation endpoint whose wire is the CLI's
// own `/v1/generate`; Floway translates every inbound protocol onto Anthropic
// Messages and then onto that body. None of the OpenAI-vendor rewrite or
// Responses-shim flags apply — those shape an upstream that speaks one of
// Floway's own protocols verbatim.
export const CMDCODE_DEFAULT_FLAGS: FlagDefaults = {
  'vendor-deepseek': false,
  'vendor-qwen': false,
  'vendor-kimi': false,
  'anthropic-messages-web-search-shim': false,
  'openai-responses-web-search-shim': false,
  'openai-responses-image-generation-shim': false,
  'openai-responses-compact-shim': false,
  'openai-responses-compact-decrypt': false,
  'openai-responses-collaboration-shim': false,
  'openai-responses-agent-message-shim': false,
  'serialize-stream-items': false,
  'disable-reasoning-on-forced-tool-choice': false,
  'empty-tools-tool-choice-none': false,
  'rewrite-mid-conv-system-to-user': false,
  'rewrite-disallowed-mid-conv-system-to-user': false,
  'rewrite-developer-to-system': false,
  'rewrite-system-to-developer': false,
  'strip-billing-attribution': false,
  'strip-prompt-cache-key': false,
  'usage-exclusive-cached-tokens': false,
  'openai-responses-store-false': false,
};
