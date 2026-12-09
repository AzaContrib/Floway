// HTTP transport for the OpenCode Go origin.

import type { OpencodeUpstreamConfig } from './config.ts';
import { OPENCODE_CHAT_COMPLETIONS_PATH, OPENCODE_MODELS_PATH, OPENCODE_PROJECT_HEX_LENGTH, OPENCODE_USAGE_PATH, OPENCODE_USER_AGENT } from './constants.ts';
import { joinBaseAndPath, sha256JsonHex, type FetchInit, type UpstreamFetchOptions } from '@floway-dev/provider';

// A session id the upstream accepts as an OpenCode CLI session. The gate only
// uses it for affinity and prompt-cache routing, so a stable derived value is
// enough; it never needs to be a real client-minted id.
export const opencodeSessionId = (seed: string): string =>
  `ses_${sha256JsonHex(seed, 'opencode-session:').slice(0, 32)}`;

// The v2 gate rejects canonical `prj_*` ids and wants a bare 40-character hex
// git root commit.
export const opencodeProjectId = (seed: string): string =>
  sha256JsonHex(seed, 'opencode-project:').slice(0, OPENCODE_PROJECT_HEX_LENGTH);

// The v2 CLI header set the gate fingerprints. x-opencode-request is
// deliberately absent: the v2 gate rejects it with 403.
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/gateway/upstream.go
export const opencodeHeaders = (apiKey: string, sessionSeed: string): Headers => {
  const session = opencodeSessionId(sessionSeed);
  return new Headers({
    Authorization: `Bearer ${apiKey}`,
    Accept: '*/*',
    'User-Agent': OPENCODE_USER_AGENT,
    'x-opencode-client': 'cli',
    'x-session-affinity': session,
    'X-Session-Id': session,
    'x-opencode-session': session,
    'x-opencode-session-id': session,
    'x-opencode-project': opencodeProjectId(sessionSeed),
  });
};

export const opencodeFetchChatCompletions = async (
  config: OpencodeUpstreamConfig,
  init: FetchInit,
  options: UpstreamFetchOptions & { sessionSeed: string },
): Promise<Response> => {
  const headers = opencodeHeaders(config.apiKey, options.sessionSeed);
  if (!headers.has('Content-Type') && init.body !== undefined) headers.set('Content-Type', 'application/json');
  for (const [name, value] of options.extraHeaders ?? []) headers.set(name, value);
  return await options.wrapUpstreamCall(() => options.fetcher(joinBaseAndPath(config.baseUrl, OPENCODE_CHAT_COMPLETIONS_PATH), { ...init, headers }));
};

export const opencodeFetchModels = (config: OpencodeUpstreamConfig, fetcher: UpstreamFetchOptions['fetcher']): Promise<Response> =>
  fetcher(joinBaseAndPath(config.baseUrl, OPENCODE_MODELS_PATH), { method: 'GET', headers: opencodeHeaders(config.apiKey, config.baseUrl) });

export const opencodeFetchUsage = (config: OpencodeUpstreamConfig, fetcher: UpstreamFetchOptions['fetcher']): Promise<Response> =>
  fetcher(joinBaseAndPath(config.baseUrl, OPENCODE_USAGE_PATH), { method: 'GET', headers: opencodeHeaders(config.apiKey, config.baseUrl) });
