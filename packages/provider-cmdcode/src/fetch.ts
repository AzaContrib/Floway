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
import { CMDCODE_CLI_ENVIRONMENT, CMDCODE_CLI_VERSION, CMDCODE_GENERATE_PATH, CMDCODE_PROJECT_SLUG, CMDCODE_TASTE_LEARNING, CMDCODE_USER_AGENT } from './constants.ts';
import { joinBaseAndPath, type FetchInit, type UpstreamFetchOptions } from '@floway-dev/provider';

// The baseline identity every Command Code call carries, used by generation,
// catalog and quota requests alike.
export const cmdcodeHeaders = (apiKey: string, sessionId?: string, zdr = false): Headers => {
  const headers = new Headers({
    Authorization: `Bearer ${apiKey}`,
    'User-Agent': CMDCODE_USER_AGENT,
    'x-command-code-version': CMDCODE_CLI_VERSION,
    'x-cli-environment': CMDCODE_CLI_ENVIRONMENT,
  });
  // Generation-only headers: the project slug, the taste-learning opt-out and
  // the per-conversation session id the upstream uses for sticky routing and
  // prompt caching.
  if (zdr) headers.set('X-Cmd-Zdr', '1');
  if (sessionId !== undefined) {
    headers.set('x-project-slug', CMDCODE_PROJECT_SLUG);
    headers.set('x-taste-learning', CMDCODE_TASTE_LEARNING);
    if (sessionId !== '') headers.set('x-session-id', sessionId);
  }
  return headers;
};

export const cmdcodeFetchGenerate = async (
  config: CmdcodeUpstreamConfig,
  init: FetchInit,
  options: UpstreamFetchOptions & { sessionId: string },
): Promise<Response> => {
  const headers = cmdcodeHeaders(config.apiKey, options.sessionId, config.zdr);
  headers.set('Content-Type', 'application/json');
  headers.set('Accept', 'text/event-stream');
  for (const [name, value] of options.extraHeaders ?? []) headers.set(name, value);
  return await options.wrapUpstreamCall(() => options.fetcher(joinBaseAndPath(config.baseUrl, CMDCODE_GENERATE_PATH), { ...init, headers }));
};
