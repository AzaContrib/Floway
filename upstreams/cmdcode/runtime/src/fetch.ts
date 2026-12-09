// HTTP transport for the Command Code upstream.
//
// Generation goes to `POST /v1/generate` (the CLI's own endpoint) rather than
// the OpenAI shim: the shim drops fields the CLI sends and the gateway needs
// (thread affinity, ZDR selection, per-model reasoning efforts), and the
// response is a richer SSE protocol than Chat Completions chunks.
//
// Every request carries the official CLI's identity headers; the upstream keys
// request handling off them.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L400-L440

import type { CmdcodeUpstreamConfig } from './config.ts';
import { CMDCODE_CLI_ENVIRONMENT, CMDCODE_CLI_VERSION, CMDCODE_PROJECT_SLUG, CMDCODE_TASTE_LEARNING, CMDCODE_USER_AGENT } from './constants.ts';
import { secret, type HttpHeaders } from '@floway-dev/pipeline';
import { joinBaseAndPath } from '@floway-dev/upstream';

export interface CmdcodeHeaderOptions {
  sessionId?: string | undefined;
  zdr?: boolean | undefined;
  // Reported CLI version. Defaults to the built-in CMDCODE_CLI_VERSION;
  // callers pass the upstream's configured override when one is set.
  cliVersion?: string | undefined;
}

// The baseline identity every Command Code call carries, used by generation,
// catalog and quota requests alike.
export const cmdcodeHeaders = (apiKey: string, options: CmdcodeHeaderOptions = {}): Headers => {
  const headers = new Headers({
    Authorization: `Bearer ${apiKey}`,
    'User-Agent': CMDCODE_USER_AGENT,
    'x-command-code-version': options.cliVersion ?? CMDCODE_CLI_VERSION,
    'x-cli-environment': CMDCODE_CLI_ENVIRONMENT,
  });
  // Generation-only headers: the project slug, the taste-learning opt-out and
  // the per-conversation session id the upstream uses for sticky routing and
  // prompt caching.
  if (options.zdr === true) headers.set('X-Cmd-Zdr', '1');
  if (options.sessionId !== undefined) {
    headers.set('x-project-slug', CMDCODE_PROJECT_SLUG);
    headers.set('x-taste-learning', CMDCODE_TASTE_LEARNING);
    if (options.sessionId !== '') headers.set('x-session-id', options.sessionId);
  }
  return headers;
};

// The same identity as pipeline header entries for the generation request,
// with the credential wrapped as a pipeline secret.
export const cmdcodeHttpHeaders = (config: CmdcodeUpstreamConfig, sessionId: string): HttpHeaders => [
  ['authorization', secret(`Bearer ${config.apiKey}`)],
  ['user-agent', CMDCODE_USER_AGENT],
  ['x-command-code-version', config.cliVersion ?? CMDCODE_CLI_VERSION],
  ['x-cli-environment', CMDCODE_CLI_ENVIRONMENT],
  ['content-type', 'application/json'],
  ['accept', 'text/event-stream'],
  ['x-project-slug', CMDCODE_PROJECT_SLUG],
  ['x-taste-learning', CMDCODE_TASTE_LEARNING],
  ...(config.zdr ? [['x-cmd-zdr', '1'] as const] : []),
  ...(sessionId !== '' ? [['x-session-id', sessionId] as const] : []),
];

export const cmdcodeGenerateUrl = (config: CmdcodeUpstreamConfig): string =>
  joinBaseAndPath(config.baseUrl, '/v1/generate');
