// OpenCode Zen / Zen Go upstream constants.
//
// Floway consumes the Go plan's keyed origin directly. The reference gateway
// whose wire knowledge this package ports:
// https://github.com/jasonxu114514/opencode2api (internal/gateway/upstream.go,
// internal/models/discovery.go, and internal/httpx/client.go at the current
// `main`).
//
// The Go origin is a v2 gate: it expects the OpenCode 2.x CLI fingerprint on
// every request. Its chat-completions shim serves every chat model the plan
// includes, including models whose native API is Responses or Anthropic, so
// Floway advertises the OpenAI Chat Completions endpoint for the whole catalog.

export const OPENCODE_DEFAULT_BASE_URL = 'https://opencode.ai/zen/go';

// Paths on the Go origin.
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/protocol/protocol.go
export const OPENCODE_CHAT_COMPLETIONS_PATH = '/v1/chat/completions';
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/models/discovery.go
export const OPENCODE_MODELS_PATH = '/v1/models';
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/admin/model_quotas.go
export const OPENCODE_USAGE_PATH = '/v1/usage';

// The OpenCode 2.x CLI identity the v2 gate fingerprints.
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/httpx/client.go
export const OPENCODE_CLIENT_VERSION = '2.1.1';
export const OPENCODE_USER_AGENT = `opencode/latest/${OPENCODE_CLIENT_VERSION}/cli`;

// The v2 gate rejects canonical `prj_*` project ids; it wants a bare 40-hex
// git root commit. Floway derives a stable one per upstream.
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/gateway/upstream.go
export const OPENCODE_PROJECT_HEX_LENGTH = 40;
