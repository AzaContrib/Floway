import { Hono } from 'hono';
import { z } from 'zod';

import { getRepo } from '@floway-dev/gateway-repo';
import {
  getRuntimeLocation,
  userFromContext,
  zValidator,
  type AuthVars,
  type CtxWithJson,
} from '@floway-dev/gateway-runtime';
import type { Fetcher } from '@floway-dev/http';
import { createUpstreamRuntimeRepo } from '@floway-dev/upstream';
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
  assertExperientialLabsUpstreamRecord,
  experientialLabsStateSurvivesConfigChange,
  experientialLabsUpstreamRegistration,
  parseExperientialLabsUpstreamConfig,
  readExperientialLabsUpstreamState,
  refreshExperientialLabsUsageProbe,
  type ExperientialLabsUpstreamConfig as StoredExperientialLabsUpstreamConfig,
  type ExperientialLabsUpstreamState as StoredExperientialLabsUpstreamState,
} from '@floway-dev/upstream-experiential-labs';

type ExperientialLabsUpstreamConfig = Omit<StoredExperientialLabsUpstreamConfig, 'apiKey'> & {
  apiKey?: string;
  apiKeySet?: boolean;
};

export type ExperientialLabsDashboardUpstreamRecord = DashboardUpstreamRecordBase & {
  kind: 'experiential-labs';
  config: ExperientialLabsUpstreamConfig;
  state: StoredExperientialLabsUpstreamState | null;
};

const experientialLabsConfigSchema = z.object({
  apiKey: z.string().min(1),
});

const experientialLabsUsageBody = recordOnlyBody;

const createExperientialLabsControlPlaneRoutes = (deps: UpstreamControlPlaneRouteDeps) => {
  const experientialLabsUsage = async (c: CtxWithJson<typeof experientialLabsUsageBody>) => {
    const { record } = c.req.valid('json');
    const accessError = await deps.fullUpstreamActionError(userFromContext(c), record.id);
    if (accessError) return c.json({ error: accessError.error }, accessError.status);
    if (record.kind !== 'experiential-labs') {
      return c.json({ error: 'Upstream is not an Experiential Labs upstream' }, 400);
    }
    let config: StoredExperientialLabsUpstreamConfig;
    let fetcher: Fetcher;
    try {
      config = parseExperientialLabsUpstreamConfig(record.config);
      fetcher = await resolveControlPlaneFetcher({
        override: record.proxy_fallback_list,
        upstreamId: record.id || undefined,
        runtimeLocation: getRuntimeLocation(c.req.raw),
      });
    } catch (error) {
      return c.json({ error: upstreamErrorMessage(error) }, 400);
    }
    const runtimeRepo = createUpstreamRuntimeRepo(getRepo());
    try {
      const observation = await refreshExperientialLabsUsageProbe(record.id, config, fetcher, runtimeRepo);
      return c.json({ observation });
    } catch (error) {
      return c.json({ error: upstreamErrorMessage(error).replaceAll(config.apiKey, '[redacted]') }, 502);
    }
  };

  return new Hono<{ Variables: AuthVars }>()
    .post('/usage', zValidator('json', experientialLabsUsageBody), experientialLabsUsage);
};

export const experientialLabsControlPlaneRegistration = defineUpstreamControlPlaneRegistration<ExperientialLabsDashboardUpstreamRecord>()({
  kind: 'experiential-labs',
  runtime: experientialLabsUpstreamRegistration,
  createBodyFields: {
    config: experientialLabsConfigSchema,
  },
  normalizeConfig: record => assertExperientialLabsUpstreamRecord(record).config,
  stateSurvivesConfigChange: (previousConfig, nextConfig) =>
    experientialLabsStateSurvivesConfigChange(previousConfig, nextConfig as StoredExperientialLabsUpstreamConfig),
  serializeRedacted: (base, upstream) => {
    const { config } = assertExperientialLabsUpstreamRecord(upstream);
    return {
      ...base,
      kind: 'experiential-labs' as const,
      config: { apiKeySet: hasSecret(config.apiKey) },
      state: upstream.state === null ? null : readExperientialLabsUpstreamState(upstream.state),
    };
  },
  serializeFull: (base, upstream) => {
    const { config } = assertExperientialLabsUpstreamRecord(upstream);
    return {
      ...base,
      kind: 'experiential-labs' as const,
      config: cloneValue(config),
      state: upstream.state === null ? null : readExperientialLabsUpstreamState(upstream.state),
    };
  },
  serializeBlueprint: base => ({
    ...base,
    kind: 'experiential-labs' as const,
    config: { apiKey: '' } satisfies StoredExperientialLabsUpstreamConfig,
    state: null,
  }),
  createRoutes: createExperientialLabsControlPlaneRoutes,
});

export type ExperientialLabsControlPlaneRoutes = ReturnType<typeof createExperientialLabsControlPlaneRoutes>;
