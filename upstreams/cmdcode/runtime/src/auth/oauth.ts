// Command Code OAuth helper.
//
// Command Code authorizes the CLI through its studio page rather than a PKCE
// token exchange: the browser is sent to
// `<studio>/studio/auth/cli?callback=<url>&state=<state>&mode=redirect`, and the
// studio redirects back to `<callback>?apiKey=…&state=…&userId=…&userName=…&keyName=…`.
// The credential is the `apiKey` query parameter; there is no token endpoint,
// no refresh token, and no verifier to keep. So the gateway holds only the
// state token, and the callback link is parsed locally (the gateway never
// fetches it).
//
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/oauth.go#L176-L179
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/oauth.go#L581-L617

import { CMDCODE_DEFAULT_BASE_URL, CMDCODE_STUDIO_URL } from '../constants.ts';
import { cmdcodeHeaders } from '../fetch.ts';
import type { Fetcher } from '@floway-dev/http';

// Random URL-safe state token minted per authorization flow.
export const newCmdcodeOAuthState = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};

export const buildCmdcodeAuthorizeUrl = (input: { callbackUrl: string; state: string }): string => {
  const url = new URL('/studio/auth/cli', CMDCODE_STUDIO_URL);
  url.searchParams.set('callback', input.callbackUrl);
  url.searchParams.set('state', input.state);
  url.searchParams.set('mode', 'redirect');
  return url.toString();
};

export interface CmdcodeOAuthCallback {
  apiKey: string;
  state: string;
  userId: string | null;
  userName: string | null;
  keyName: string | null;
}

// Reads the credential out of the URL the browser was redirected to. The
// payload is extracted locally: the gateway never fetches the pasted URL, so an
// attacker-supplied link cannot turn this into a request forgery, and the state
// comparison still applies at the caller.
export const parseCmdcodeCallbackUrl = (rawUrl: string): CmdcodeOAuthCallback => {
  const trimmed = rawUrl.trim();
  if (trimmed === '') throw new Error('callback link is required');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throw new Error('parse callback link: not a URL', { cause });
  }
  const query = parsed.searchParams;
  if (query.get('callback') !== null && query.get('apiKey') === null) {
    throw new Error('that is the authorization link, not the callback link: finish authorizing in the browser, then copy the link from the address bar');
  }
  const error = query.get('error');
  if (error !== null) {
    throw new Error(`authorization denied: ${query.get('error_description') ?? error}`);
  }
  const apiKey = query.get('apiKey');
  const state = query.get('state');
  if (apiKey === null || apiKey === '' || state === null || state === '') {
    throw new Error('the link is missing apiKey / state: copy the full link from the address bar after the redirect');
  }
  return {
    apiKey,
    state,
    userId: query.get('userId'),
    userName: query.get('userName'),
    keyName: query.get('keyName'),
  };
};

// The identity behind a Command Code key: /v1/whoami with limits included.
// The response nests the user under `org` members or a top-level `user`, so
// every field is read defensively and absence stays absence.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/quota.go#L449-L462
export interface CmdcodeAccountIdentity {
  name: string | null;
  email: string | null;
  plan: string | null;
  orgId: string | null;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;

const stringField = (obj: Record<string, unknown> | null, ...keys: string[]): string | null => {
  if (obj === null) return null;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
};

export const fetchCmdcodeAccountIdentity = async (input: { apiKey: string; baseUrl: string; cliVersion?: string | undefined; fetcher: Fetcher }): Promise<CmdcodeAccountIdentity> => {
  const url = new URL('/v1/whoami', input.baseUrl);
  url.searchParams.set('limits', '1');
  const headers = cmdcodeHeaders(input.apiKey, { cliVersion: input.cliVersion });
  headers.set('Accept', 'application/json');
  const response = await input.fetcher(url.toString(), { method: 'GET', headers });
  if (!response.ok) {
    const body = (await response.text()).trim().slice(0, 256);
    throw new Error(`Command Code whoami returned ${response.status}${body === '' ? '' : `: ${body}`}`);
  }
  const parsed = record(await response.json());
  const data = record(parsed?.data) ?? parsed;
  const org = record(data?.org);
  const user = record(data?.user) ?? org;
  return {
    name: stringField(user, 'name', 'userName', 'displayName') ?? stringField(org, 'name'),
    email: stringField(user, 'email') ?? stringField(org, 'email'),
    plan: stringField(data, 'plan', 'planId') ?? stringField(org, 'plan', 'planId'),
    orgId: stringField(org, 'id'),
  };
};

// The base URL a freshly authorized account belongs to. The OAuth link carries
// no origin, so an import keeps whatever the draft editor already holds and
// only falls back to the default.
export const cmdcodeBaseUrlOrDefault = (value: string | undefined): string =>
  value !== undefined && value.trim() !== '' ? value.trim() : CMDCODE_DEFAULT_BASE_URL;
