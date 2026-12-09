import { resolveControlPlaneFetcher } from './proxy-resolution.ts';
import { upstreamErrorMessage as errorMessage } from './shared.ts';
import { fullUpstreamActionError } from '../../access-control/upstream-edit.ts';
import { userFromContext } from '../../middleware/auth.ts';
import type { CtxWithJson } from '../../middleware/zod-validator.ts';
import { getRepo } from '../../repo/index.ts';
import { getRuntimeLocation } from '../../runtime/runtime-info.ts';
import type { cmdcodeOAuthAuthorizeUrlBody, cmdcodeOAuthExchangeBody, cmdcodeProbeBody } from '../schemas.ts';
import { saveUpstream } from '../shared/save-upstreams.ts';
import { isRecord, type Fetcher, type UpstreamRecord } from '@floway-dev/provider';
import {
  CmdcodeApiKeyRejectedError,
  buildCmdcodeAuthorizeUrl,
  cmdcodeBaseUrlOrDefault,
  fetchCmdcodeAccountIdentity,
  fetchCmdcodeQuotaSnapshot,
  parseCmdcodeCallbackUrl,
  parseCmdcodeUpstreamConfig,
  type CmdcodeQuotaEntry,
  type CmdcodeUpstreamConfig,
  type CmdcodeUpstreamState,
} from '@floway-dev/provider-cmdcode';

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

const resolveFetcher = async (c: Parameters<typeof getRuntimeLocation>[0], record: { id: string; proxy_fallback_list?: unknown }): Promise<Fetcher> => await resolveControlPlaneFetcher({
  override: Array.isArray(record.proxy_fallback_list) ? record.proxy_fallback_list as never : undefined,
  upstreamId: record.id === '' ? undefined : record.id,
  runtimeLocation: getRuntimeLocation(c),
});

const ingest = async (input: { apiKey: string; baseUrl: string; zdr: boolean; fetcher: Fetcher }): Promise<{ config: CmdcodeUpstreamConfig; state: CmdcodeUpstreamState }> => {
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
    config: { baseUrl: input.baseUrl, apiKey: input.apiKey, zdr: input.zdr },
    state: {
      account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan },
      quota,
    },
  };
};

export const cmdcodeOAuthAuthorizeUrl = async (c: CtxWithJson<typeof cmdcodeOAuthAuthorizeUrlBody>) => {
  const { record, state, callback_url } = c.req.valid('json');
  const accessError = await fullUpstreamActionError(userFromContext(c), record.id);
  if (accessError) return c.json({ error: accessError.error }, accessError.status);
  const authorize_url = buildCmdcodeAuthorizeUrl({ callbackUrl: callback_url ?? DEFAULT_CALLBACK_URL, state });
  return c.json({ authorize_url });
};

export const cmdcodeOAuthExchange = async (c: CtxWithJson<typeof cmdcodeOAuthExchangeBody>) => {
  const { record, callback_url } = c.req.valid('json');
  if (record.kind !== 'cmdcode') return c.json({ error: 'Upstream is not a Command Code upstream' }, 400);
  const accessError = await fullUpstreamActionError(userFromContext(c), record.id);
  if (accessError) return c.json({ error: accessError.error }, accessError.status);

  let callback;
  try {
    callback = parseCmdcodeCallbackUrl(callback_url);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let fetcher: Fetcher;
  try {
    fetcher = await resolveFetcher(c.req.raw, record);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let ingestion: { config: CmdcodeUpstreamConfig; state: CmdcodeUpstreamState };
  try {
    ingestion = await ingest({ apiKey: callback.apiKey, baseUrl: draftBaseUrl(record.config), zdr: draftZdr(record.config), fetcher });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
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
    await saveUpstream({ previous: dbRecord, next });
  }

  return c.json({ patch: { config: ingestion.config, state: ingestion.state } });
};

export const cmdcodeProbe = async (c: CtxWithJson<typeof cmdcodeProbeBody>) => {
  const { record } = c.req.valid('json');
  if (record.kind !== 'cmdcode') return c.json({ error: 'Quota probe is only supported for cmdcode upstreams' }, 400);
  const accessError = await fullUpstreamActionError(userFromContext(c), record.id);
  if (accessError) return c.json({ error: accessError.error }, accessError.status);

  let config: CmdcodeUpstreamConfig;
  try {
    config = parseCmdcodeUpstreamConfig(record.config);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let fetcher: Fetcher;
  try {
    fetcher = await resolveFetcher(c.req.raw, record);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let state: CmdcodeUpstreamState;
  try {
    const identity = await fetchCmdcodeAccountIdentity({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetcher });
    const quota = await fetchCmdcodeQuotaSnapshot({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetcher });
    state = {
      account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan },
      quota,
    };
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 502);
  }

  if (record.id !== '') {
    await getRepo().upstreams.saveState(record.id, () => state);
  }
  return c.json({ patch: { state } });
};
