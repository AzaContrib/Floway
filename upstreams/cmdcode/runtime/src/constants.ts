// Command Code upstream constants. Command Code is a coding-agent
// subscription API whose public surface is an OpenAI Chat Completions
// shim; the wire format behind it is the CLI's own `/v1/generate` request.
// The identity headers below mirror the official command-code CLI, which is
// what the upstream keys its request handling off.
//
// Reference implementation whose wire knowledge this package ports:
// https://github.com/peach0x33a/cmdcode2api (internal/app/cc.go, oauth.go,
// models.go, quota.go, events.go at commit a93ee0d).

// Default Command Code API origin. Operators may point the upstream at another
// origin (self-hosted or regional), so it is only the starting value.
export const CMDCODE_DEFAULT_BASE_URL = 'https://api.commandcode.ai';

// Browser-facing studio origin that starts the CLI authorization flow.
// https://commandcode.ai
export const CMDCODE_STUDIO_URL = 'https://commandcode.ai';

// The CLI's own identity headers. The upstream reads them to decide request
// handling, so staying identical to the real client is safer than
// advertising ourselves. The version below is the default reported version:
// the release the reference gateway last verified the wire against. The
// upstream rejects older reported versions with `upgrade_required` (403)
// instead of serving the request, so an operator can override it per
// upstream (see `cliVersion` in config.ts) when a newer CLI ships.
// https://github.com/peach0x33a/cmdcode2api/blob/df418c3/internal/app/cc.go#L454-L475
// https://github.com/peach0x33a/cmdcode2api/blob/df418c3/internal/app/cc.go#L545-L551
export const CMDCODE_CLI_VERSION = '1.96.2';
export const CMDCODE_CLI_ENVIRONMENT = 'production';
export const CMDCODE_USER_AGENT = 'cli';
export const CMDCODE_PROJECT_SLUG = 'workspace';
export const CMDCODE_TASTE_LEARNING = 'false';

// Endpoint paths on the Command Code origin.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L440-L450
export const CMDCODE_GENERATE_PATH = '/v1/generate';
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/models.go#L199-L208
export const CMDCODE_MODELS_PATH = '/provider/v1/models';
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/quota.go#L449-L539
export const CMDCODE_WHOAMI_PATH = '/v1/whoami';
export const CMDCODE_BILLING_CREDITS_PATH = '/v1/billing/credits';
export const CMDCODE_BILLING_SUBSCRIPTIONS_PATH = '/v1/billing/subscriptions';
export const CMDCODE_USAGE_SUMMARY_PATH = '/v1/usage/summary';

// The CLI defaults to 64k output tokens and the upstream accepts at most 200k.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L719-L722
export const CMDCODE_DEFAULT_MAX_TOKENS = 64_000;
export const CMDCODE_MAX_TOKENS = 200_000;

// One SSE event can carry a whole tool-call input, so a line budget is large.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L447-L451
export const CMDCODE_MAX_SSE_EVENT_BYTES = 32 * 1024 * 1024;
