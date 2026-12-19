// Experiential Labs inference and management endpoints.
// https://docs.experientiallabs.ai/reference/list-models
// https://docs.experientiallabs.ai/reference/openrouter-get-credits
// https://docs.experientiallabs.ai/reference/openrouter-get-current-key

export const EXPERIENTIAL_LABS_BASE_URL = 'https://api.experientiallabs.ai';

export const EXPERIENTIAL_LABS_MODELS_PATH = '/v1/models';
export const EXPERIENTIAL_LABS_CHAT_COMPLETIONS_PATH = '/v1/chat/completions';
export const EXPERIENTIAL_LABS_RESPONSES_PATH = '/v1/responses';
export const EXPERIENTIAL_LABS_MESSAGES_PATH = '/v1/messages';
export const EXPERIENTIAL_LABS_MESSAGES_COUNT_TOKENS_PATH = '/v1/messages/count_tokens';
export const EXPERIENTIAL_LABS_GEMINI_MODELS_PATH = '/v1beta/models';
export const EXPERIENTIAL_LABS_CREDITS_PATH = '/api/v1/credits';
export const EXPERIENTIAL_LABS_KEY_PATH = '/api/v1/key';

// Anthropic Messages endpoints require the protocol version header.
// https://docs.experientiallabs.ai/docs/anthropic-messages
export const EXPERIENTIAL_LABS_ANTHROPIC_VERSION = '2023-06-01';
