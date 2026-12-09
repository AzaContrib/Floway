import { Hono } from 'hono';
import { z } from 'zod';

import { getRepo } from '@floway-dev/gateway-repo';
import { getRuntimeLocation, userFromContext, zValidator, type AuthVars, type CtxWithJson } from '@floway-dev/gateway-runtime';
import type { Fetcher } from '@floway-dev/http';
import {
  cloneValue,
  defineUpstreamControlPlaneRegistration,
  hasSecret,
  recordOnlyBody,
  resolveControlPlaneFetcher,
  upstreamErrorMessage,
  type DashboardUpstreamRecordBase,
  type UpstreamControlPlaneRouteDeps,
} from '@floway-dev/upstream-control-plane';
import {
  assertOpencodeUpstreamRecord,
  fetchOpencodeQuota,
  opencodeStateSurvivesConfigChange,
  opencodeUpstreamRegistration,
  parseOpencodeUpstreamConfig,
  type OpencodeUpstreamConfig as StoredOpencodeUpstreamConfig,
} from '@floway-dev/upstream-opencode';
import {
  assertOpencodeUpstreamState,
  EMPTY_OPENCODE_STATE,
  readOpencodeUpstreamState,
  type OpencodeUpstreamState as StoredOpencodeUpstreamState,
} from '@floway-dev/upstream-opencode-shared';

type OpencodeUpstreamConfig = Omit<StoredOpencodeUpstreamConfig, 'apiKey'> & {
  apiKey?: string;
  apiKeySet?: boolean;
};

export type OpencodeDashboardUpstreamRecord = DashboardUpstreamRecordBase & {
  kind: 'opencode';
  config: OpencodeUpstreamConfig;
  state: StoredOpencodeUpstreamState | null;
};

const opencodeConfigSchema = z.object({
  baseUrl: z.string().exactOptional(),
  apiKey: z.string().min(1),
});

const opencodeProbeBody = recordOnlyBody;

const createOpencodeControlPlaneRoutes = (deps: UpstreamControlPlaneRouteDeps) => {
  const resolveFetcher = async (c: { req: { raw: Request } }, record: { id: string; proxy_fallback_list?: unknown }): Promise<Fetcher> =>
    await resolveControlPlaneFetcher({
      override: Array.isArray(record.proxy_fallback_list) ? record.proxy_fallback_list as never : undefined,
      upstreamId: record.id === '' ? undefined : record.id,
      runtimeLocation: getRuntimeLocation(c.req.raw),
    });

  const opencodeProbe = async (c: CtxWithJson<typeof opencodeProbeBody>) => {
    const { record } = c.req.valid('json');
    if (record.kind !== 'opencode') return c.json({ error: 'Quota probe is only supported for opencode upstreams' }, 400);
    const accessError = await deps.fullUpstreamActionError(userFromContext(c), record.id);
    if (accessError) return c.json({ error: accessError.error }, accessError.status);

    let config: StoredOpencodeUpstreamConfig;
    try {
      config = parseOpencodeUpstreamConfig(record.config);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let fetcher: Fetcher;
    try {
      fetcher = await resolveFetcher(c, record);
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 400);
    }

    let state: StoredOpencodeUpstreamState;
    try {
      state = { quota: await fetchOpencodeQuota(config, fetcher) };
    } catch (err) {
      return c.json({ error: upstreamErrorMessage(err) }, 502);
    }

    if (record.id !== '') {
      await getRepo().upstreams.saveState(record.id, () => state);
    }
    return c.json({ patch: { state } });
  };

  return new Hono<{ Variables: AuthVars }>()
    .post('/probe', zValidator('json', opencodeProbeBody), opencodeProbe);
};

export const opencodeControlPlaneRegistration = defineUpstreamControlPlaneRegistration<OpencodeDashboardUpstreamRecord>()({
  kind: 'opencode',
  runtime: opencodeUpstreamRegistration,
  createBodyFields: {
    config: opencodeConfigSchema,
    state: z.unknown().exactOptional(),
  },
  normalizeConfig: record => assertOpencodeUpstreamRecord(record).config,
  validateCreateState: raw => {
    const state = raw ?? null;
    readOpencodeUpstreamState(state);
    return state;
  },
  normalizeImportState: raw => {
    assertOpencodeUpstreamState(raw);
    return raw;
  },
  stateSurvivesConfigChange: (previousConfig, nextConfig) =>
    opencodeStateSurvivesConfigChange(previousConfig, nextConfig as StoredOpencodeUpstreamConfig),
  serializeRedacted: (base, upstream) => {
    const { config } = assertOpencodeUpstreamRecord(upstream);
    assertOpencodeUpstreamState(upstream.state);
    return {
      ...base,
      kind: 'opencode' as const,
      config: { baseUrl: config.baseUrl, apiKeySet: hasSecret(config.apiKey) },
      state: upstream.state === null ? null : cloneValue(upstream.state) as StoredOpencodeUpstreamState,
    };
  },
  serializeFull: (base, upstream) => {
    const { config } = assertOpencodeUpstreamRecord(upstream);
    assertOpencodeUpstreamState(upstream.state);
    return {
      ...base,
      kind: 'opencode' as const,
      config: cloneValue(config),
      state: upstream.state === null ? null : cloneValue(upstream.state) as StoredOpencodeUpstreamState,
    };
  },
  serializeBlueprint: base => ({
    ...base,
    kind: 'opencode' as const,
    config: { baseUrl: 'https://opencode.ai/zen/go', apiKey: '' },
    state: EMPTY_OPENCODE_STATE,
  }),
  createRoutes: createOpencodeControlPlaneRoutes,
});

export type OpencodeControlPlaneRoutes = ReturnType<typeof createOpencodeControlPlaneRoutes>;
