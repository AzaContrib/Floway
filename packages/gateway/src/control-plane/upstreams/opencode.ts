import { resolveControlPlaneFetcher } from './proxy-resolution.ts';
import { upstreamErrorMessage as errorMessage } from './shared.ts';
import { fullUpstreamActionError } from '../../access-control/upstream-edit.ts';
import { userFromContext } from '../../middleware/auth.ts';
import type { CtxWithJson } from '../../middleware/zod-validator.ts';
import { getRepo } from '../../repo/index.ts';
import { getRuntimeLocation } from '../../runtime/runtime-info.ts';
import type { opencodeProbeBody } from '../schemas.ts';
import type { Fetcher } from '@floway-dev/provider';
import { fetchOpencodeQuota, parseOpencodeUpstreamConfig, type OpencodeUpstreamConfig, type OpencodeUpstreamState } from '@floway-dev/provider-opencode';

const resolveFetcher = async (c: Parameters<typeof getRuntimeLocation>[0], record: { id: string; proxy_fallback_list?: unknown }): Promise<Fetcher> => await resolveControlPlaneFetcher({
  override: Array.isArray(record.proxy_fallback_list) ? record.proxy_fallback_list as never : undefined,
  upstreamId: record.id === '' ? undefined : record.id,
  runtimeLocation: getRuntimeLocation(c),
});

export const opencodeProbe = async (c: CtxWithJson<typeof opencodeProbeBody>) => {
  const { record } = c.req.valid('json');
  if (record.kind !== 'opencode') return c.json({ error: 'Quota probe is only supported for opencode upstreams' }, 400);
  const accessError = await fullUpstreamActionError(userFromContext(c), record.id);
  if (accessError) return c.json({ error: accessError.error }, accessError.status);

  let config: OpencodeUpstreamConfig;
  try {
    config = parseOpencodeUpstreamConfig(record.config);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let fetcher: Fetcher;
  try {
    fetcher = await resolveFetcher(c.req.raw, record);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }

  let state: OpencodeUpstreamState;
  try {
    state = { quota: await fetchOpencodeQuota(config, fetcher) };
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 502);
  }

  if (record.id !== '') {
    await getRepo().upstreams.saveState(record.id, () => state);
  }
  return c.json({ patch: { state } });
};
