import type { FlagDefaults } from '@floway-dev/provider';

// Exhaustive flag defaults for OpenCode upstreams.
//
// OpenCode is consumed through its OpenAI Chat Completions shim; the upstream
// performs any protocol translation itself, so none of the vendor rewrite or
// Responses-shim flags apply.
export const OPENCODE_DEFAULT_FLAGS: FlagDefaults = {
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
