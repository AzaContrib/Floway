// HTTP transport for the OpenCode Go origin.

import { sha256 } from '@noble/hashes/sha2.js';

import type { OpencodeUpstreamConfig } from './config.ts';
import { OPENCODE_CHAT_COMPLETIONS_PATH, OPENCODE_MODELS_PATH, OPENCODE_PROJECT_HEX_LENGTH, OPENCODE_USAGE_PATH, OPENCODE_USER_AGENT } from './constants.ts';
import type { Fetcher } from '@floway-dev/http';
import { secret, type HttpHeaders } from '@floway-dev/pipeline';
import { joinBaseAndPath } from '@floway-dev/upstream';

const textEncoder = new TextEncoder();

// SHA-256 of the prefix bytes followed by the JSON encoding of the value,
// hex-encoded — the stable derivation the session/project ids below use.
export const opencodeSha256JsonHex = (value: unknown, prefix: string): string => {
  const hash = sha256.create();
  if (prefix.length > 0) hash.update(textEncoder.encode(prefix));
  hash.update(textEncoder.encode(JSON.stringify(value)));
  return Array.from(hash.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
};

// A session id the upstream accepts as an OpenCode CLI session. The gate only
// uses it for affinity and prompt-cache routing, so a stable derived value is
// enough; it never needs to be a real client-minted id.
export const opencodeSessionId = (seed: string): string =>
  `ses_${opencodeSha256JsonHex(seed, 'opencode-session:').slice(0, 32)}`;

// The v2 gate rejects canonical `prj_*` ids and wants a bare 40-character hex
// git root commit.
export const opencodeProjectId = (seed: string): string =>
  opencodeSha256JsonHex(seed, 'opencode-project:').slice(0, OPENCODE_PROJECT_HEX_LENGTH);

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

// The same v2 header set as pipeline entries for the generation request,
// with the credential wrapped as a pipeline secret.
export const opencodeHttpHeaders = (config: OpencodeUpstreamConfig, sessionSeed: string): HttpHeaders => {
  const session = opencodeSessionId(sessionSeed);
  return [
    ['authorization', secret(`Bearer ${config.apiKey}`)],
    ['accept', '*/*'],
    ['user-agent', OPENCODE_USER_AGENT],
    ['x-opencode-client', 'cli'],
    ['x-session-affinity', session],
    ['x-session-id', session],
    ['x-opencode-session', session],
    ['x-opencode-session-id', session],
    ['x-opencode-project', opencodeProjectId(sessionSeed)],
    ['content-type', 'application/json'],
  ];
};

export const opencodeChatCompletionsUrl = (config: OpencodeUpstreamConfig): string =>
  joinBaseAndPath(config.baseUrl, OPENCODE_CHAT_COMPLETIONS_PATH);

export const opencodeFetchModels = (config: OpencodeUpstreamConfig, fetcher: Fetcher): Promise<Response> =>
  fetcher(joinBaseAndPath(config.baseUrl, OPENCODE_MODELS_PATH), { method: 'GET', headers: opencodeHeaders(config.apiKey, config.baseUrl) });

export const opencodeFetchUsage = (config: OpencodeUpstreamConfig, fetcher: Fetcher): Promise<Response> =>
  fetcher(joinBaseAndPath(config.baseUrl, OPENCODE_USAGE_PATH), { method: 'GET', headers: opencodeHeaders(config.apiKey, config.baseUrl) });
