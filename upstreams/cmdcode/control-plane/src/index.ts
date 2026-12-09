import { Hono } from 'hono';
import { z } from 'zod';

import { getRepo } from '@floway-dev/gateway-repo';
import { backgroundSchedulerFromContext, getRuntimeLocation, userFromContext, zValidator, type AuthVars, type CtxWithJson } from '@floway-dev/gateway-runtime';
import type { Fetcher } from '@floway-dev/http';
import {
  assertCmdcodeUpstreamRecord,
  buildCmdcodeAuthorizeUrl,
  CMDCODE_CLI_VERSION,
  cmdcodeBaseUrlOrDefault,
  cmdcodeStateSurvivesConfigChange,
  fetchCmdcodeAccountIdentity,
  fetchCmdcodeQuotaSnapshot,
  parseCmdcodeCallbackUrl,
  parseCmdcodeUpstreamConfig,
  CmdcodeApiKeyRejectedError,
  cmdcodeUpstreamRegistration,
  type CmdcodeUpstreamConfig as StoredCmdcodeUpstreamConfig,
} from '@floway-dev/upstream-cmdcode';
import {
  assertCmdcodeUpstreamState,
  EMPTY_CMDCODE_STATE,
  readCmdcodeUpstreamState,
  type CmdcodeQuotaEntry,
  type CmdcodeUpstreamState as StoredCmdcodeUpstreamState,
} from '@floway-dev/upstream-cmdcode-shared';
import {
  cloneValue,
  defineUpstreamControlPlaneRegistration,
  hasSecret,
  recordOnlyBody,
  resolveControlPlaneFetcher,
  upstreamErrorMessage,
  upstreamRecordEnvelope,
  type DashboardUpstreamRecordBase,
  type UpstreamControlPlaneRouteDeps,
} from '@floway-dev/upstream-control-plane';
import { isRecord, type UpstreamRecord } from '@floway-dev/upstream-shared';

type CmdcodeUpstreamConfig = Omit<StoredCmdcodeUpstreamConfig, 'apiKey'> & {
  apiKey?: string;
  apiKeySet?: boolean;
};

export type CmdcodeDashboardUpstreamRecord = DashboardUpstreamRecordBase & {
  kind: 'cmdcode';
  config: CmdcodeUpstreamConfig;
  state: StoredCmdcodeUpstreamState | null;
};

const cmdcodeConfigSchema = z.object({
  baseUrl: z.string().exactOptional(),
  apiKey: z.string().min(1),
  zdr: z.boolean().exactOptional(),
  cliVersion: z.string().exactOptional(),
});

// Command Code authorizes the CLI by redirecting the browser to
// `<studio>/studio/auth/cli?callback=…&state=…&mode=redirect`; the studio then
// redirects to `<callback>?apiKey=…&state=…`. There is no PKCE verifier: the
// SPA mints and remembers only `state`, and the gateway parses the pasted
// callback link locally (it never fetches it).
const cmdcodeOAuthAuthorizeUrlBody = z.object({
  record: upstreamRecordEnvelope,
  state: z.string().min(1),
  callback_url: z.string().min(1).exactOptional(),
});

const cmdcodeOAuthExchangeBody = z.object({
  record: upstreamRecordEnvelope,
  callback_url: z.string().min(1),
});

const cmdcodeProbeBody = recordOnlyBody;

// The reference CLI binds a loopback callback listener; in a paste-the-link
// flow the browser only needs a URL whose address bar still carries the
// credential when nothing is listening. Loopback keeps the key off every
// third-party host.
const DEFAULT_CALLBACK_URL = 'http://127.0.0.1:5959/callback';

const draftBaseUrl = (config: unknown): string => {
  if (isRecord(config) && typeof config.baseUrl === 'string') return cmdcodeBaseUrlOrDefault(config.baseUrl);
  return cmdcodeBaseUrlOrDefault(undefined);
};

const draftZdr = (config: unknown): boolean => isRecord(config) && config.zdr === true;

// A blank or malformed draft override reads as the built-in default here; the
// saved record still goes through parseCmdcodeUpstreamConfig, which rejects
// a malformed value the operator actually saved.
const draftCliVersion = (config: unknown): string => {
  if (!isRecord(config) || typeof config.cliVersion !== 'string') return CMDCODE_CLI_VERSION;
  const cliVersion = config.cliVersion.trim();
  return cliVersion !== '' && /^\S+$/.test(cliVersion) ? cliVersion : CMDCODE_CLI_VERSION;
};

const ingest = async (input: { apiKey: string; baseUrl: string; zdr: boolean; cliVersion: string; fetcher: Fetcher }): Promise<{ config: StoredCmdcodeUpstreamConfig; state: StoredCmdcodeUpstreamState }> => {
  const identity = await fetchCmdcodeAccountIdentity(input);
  let quota: CmdcodeQuotaEntry | null = null;
  try {
    quota = await fetchCmdcodeQuotaSnapshot(input);
  } catch (error) {
    // A quota failure does not invalidate the credential; the identity call
    // above already proved the key works. Keep the account with no snapshot
    // so the next scheduled refresh can fill it in.
    if (error instanceof CmdcodeApiKeyRejectedError) throw error;
  }
  return {
    config: { baseUrl: input.baseUrl, apiKey: input.apiKey, zdr: input.zdr, cliVersion: input.cliVersion },
    state: {
      account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan },
      quota,
    },
  };
};

const createCmdcodeControlPlaneRoutes = (deps: UpstreamControlPlaneRouteDeps) => {
  const resolveFetcher = async (c: { req: { raw: Request } }, record: { id: string; proxy_fallback_list?: unknown }): Promise<Fetcher> =>
    await resolveControlPlaneFetcher({
      override: Array.isArray(record.proxy_fallback_list) ? record.proxy_fallback_list as never : undefined,
      upstreamId: record.id === '' ? undefined : record.id,
      runtimeLocation: getRuntimeLocation(c.req.raw),
    });

  const cmdcodeOAuthAuthorizeUrl = async (c: CtxWithJson<typeof cmdcodeOAuthAuthorizeUrlBody>) => {
    const { record, state, callback_url } = c.req.valid('json');
    const accessError = await deps.fullUpstreamActionError(userFromContext(c), record.id);
    if (accessError) return c.json({ error: accessError.error }, accessError.status);
    const authorize_url = buildCmdcodeAuthorizeUrl({ callbackUrl: callback_url ?? DEFAULT_CALLBACK_URL, state });
    return c.json({ authorize_url });
  };

  const cmdcodeOAuthExchange = async (c: CtxWithJson<typeof cmdcodeOAuthExchangeBody>) => {
    const { record, callback_url } = c.req.valid('json');
    if (record.kind !== 'cmdcode') return c.json({ error: 'Upstream is not a Command Code upstream' }, 400);
    const accessError = await deps.fullUpstreamActionError(userFromContext(c), record.id);
    if (accessError) return c.json({ error: accessError.error }, accessError.status);

    let callback;
    try {
      callback = parseCmdcodeCallbackUrl(callback_url);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let fetcher: Fetcher;
    try {
      fetcher = await resolveFetcher(c, record);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let ingestion: { config: StoredCmdcodeUpstreamConfig; state: StoredCmdcodeUpstreamState };
    try {
      ingestion = await ingest({ apiKey: callback.apiKey, baseUrl: draftBaseUrl(record.config), zdr: draftZdr(record.config), cliVersion: draftCliVersion(record.config), fetcher });
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    if (record.id !== '') {
      const dbRecord = await getRepo().upstreams.getById(record.id);
      if (!dbRecord) return c.json({ error: 'Upstream not found' }, 404);
      if (dbRecord.kind !== 'cmdcode') return c.json({ error: 'Upstream is not a Command Code upstream' }, 400);
      const next: UpstreamRecord = {
        ...dbRecord,
        config: ingestion.config,
        state: ingestion.state,
        updatedAt: new Date().toISOString(),
      };
      await deps.saveUpstream({
        previous: dbRecord,
        next,
        refreshContext: {
          runtimeLocation: getRuntimeLocation(c.req.raw),
          scheduler: backgroundSchedulerFromContext(c),
        },
      });
    }

    return c.json({ patch: { config: ingestion.config, state: ingestion.state } });
  };

  const cmdcodeProbe = async (c: CtxWithJson<typeof cmdcodeProbeBody>) => {
    const { record } = c.req.valid('json');
    if (record.kind !== 'cmdcode') return c.json({ error: 'Quota probe is only supported for cmdcode upstreams' }, 400);
    const accessError = await deps.fullUpstreamActionError(userFromContext(c), record.id);
    if (accessError) return c.json({ error: accessError.error }, accessError.status);

    let config: StoredCmdcodeUpstreamConfig;
    try {
      config = parseCmdcodeUpstreamConfig(record.config);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let fetcher: Fetcher;
    try {
      fetcher = await resolveFetcher(c, record);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let state: StoredCmdcodeUpstreamState;
    try {
      const identity = await fetchCmdcodeAccountIdentity({ apiKey: config.apiKey, baseUrl: config.baseUrl, cliVersion: config.cliVersion, fetcher });
      const quota = await fetchCmdcodeQuotaSnapshot({ apiKey: config.apiKey, baseUrl: config.baseUrl, cliVersion: config.cliVersion, fetcher });
      state = {
        account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan },
        quota,
      };
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 502);
    }

    if (record.id !== '') {
      await getRepo().upstreams.saveState(record.id, () => state);
    }
    return c.json({ patch: { state } });
  };

  return new Hono<{ Variables: AuthVars }>()
    .post('/oauth/authorize-url', zValidator('json', cmdcodeOAuthAuthorizeUrlBody), cmdcodeOAuthAuthorizeUrl)
    .post('/oauth/exchange', zValidator('json', cmdcodeOAuthExchangeBody), cmdcodeOAuthExchange)
    .post('/probe', zValidator('json', cmdcodeProbeBody), cmdcodeProbe);
};

export const cmdcodeControlPlaneRegistration = defineUpstreamControlPlaneRegistration<CmdcodeDashboardUpstreamRecord>()({
  kind: 'cmdcode',
  runtime: cmdcodeUpstreamRegistration,
  createBodyFields: {
    config: cmdcodeConfigSchema,
    state: z.unknown().exactOptional(),
  },
  normalizeConfig: record => assertCmdcodeUpstreamRecord(record).config,
  validateCreateState: raw => {
    const state = raw ?? null;
    readCmdcodeUpstreamState(state);
    return state;
  },
  normalizeImportState: raw => {
    assertCmdcodeUpstreamState(raw);
    return raw;
  },
  stateSurvivesConfigChange: (previousConfig, nextConfig) =>
    cmdcodeStateSurvivesConfigChange(previousConfig, nextConfig as StoredCmdcodeUpstreamConfig),
  serializeRedacted: (base, upstream) => {
    const { config } = assertCmdcodeUpstreamRecord(upstream);
    assertCmdcodeUpstreamState(upstream.state);
    return {
      ...base,
      kind: 'cmdcode' as const,
      config: { baseUrl: config.baseUrl, apiKeySet: hasSecret(config.apiKey), zdr: config.zdr, cliVersion: config.cliVersion },
      // The identity and quota snapshot are upstream-owned values with no
      // secret in them, so the slot crosses whole.
      state: upstream.state === null ? null : cloneValue(upstream.state) as StoredCmdcodeUpstreamState,
    };
  },
  serializeFull: (base, upstream) => {
    const { config } = assertCmdcodeUpstreamRecord(upstream);
    assertCmdcodeUpstreamState(upstream.state);
    return {
      ...base,
      kind: 'cmdcode' as const,
      config: cloneValue(config),
      state: upstream.state === null ? null : cloneValue(upstream.state) as StoredCmdcodeUpstreamState,
    };
  },
  serializeBlueprint: base => ({
    ...base,
    kind: 'cmdcode' as const,
    config: { baseUrl: 'https://api.commandcode.ai', apiKey: '', zdr: false, cliVersion: CMDCODE_CLI_VERSION },
    state: EMPTY_CMDCODE_STATE,
  }),
  createRoutes: createCmdcodeControlPlaneRoutes,
});

export type CmdcodeControlPlaneRoutes = ReturnType<typeof createCmdcodeControlPlaneRoutes>;
