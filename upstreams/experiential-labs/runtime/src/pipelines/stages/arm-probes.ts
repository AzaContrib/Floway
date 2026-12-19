import {
  parseExperientialLabsConfigFromSnapshot,
  assertExperientialLabsUpstreamRecord,
  type ExperientialLabsUpstreamConfig,
} from '../../config.ts';
import { isExperientialLabsUsageProbeDue, refreshExperientialLabsUsageProbe } from '../../probe.ts';
import {
  defineStep,
  required,
  service,
  type Result,
  type StageScope,
} from '@floway-dev/pipeline';
import type {
  HttpTransportFailure,
  OutboundHttpFramedResponse,
  UpstreamServices,
  UpstreamSnapshot,
} from '@floway-dev/upstream';
import { readExperientialLabsUpstreamState } from '@floway-dev/upstream-experiential-labs-shared';

const detachExperientialLabsProbe = (
  upstream: UpstreamSnapshot,
  config: ExperientialLabsUpstreamConfig,
  scope: Pick<StageScope<UpstreamServices>, 'detach'>,
): void => {
  if (upstream.id === '') return;
  scope.detach(async (services, log) => {
    const saved = await services.repo.upstreams.getById(upstream.id);
    if (saved === null || saved.version !== upstream.version) return;
    const savedConfig = assertExperientialLabsUpstreamRecord(saved).config;
    if (savedConfig.apiKey !== config.apiKey) return;
    const state = readExperientialLabsUpstreamState(saved.state);
    if (!isExperientialLabsUsageProbeDue(state, Date.now())) return;
    try {
      await refreshExperientialLabsUsageProbe(upstream.id, config, services.http.fetcher(upstream), services.repo, upstream.version);
    } catch (error) {
      log.warn(`Failed to refresh Experiential Labs usage for ${upstream.id}`, { error });
    }
  });
};

// A billable generation response arms the detached probe. Account-level
// failures (missing card, plan gate or rate limit) are exactly when the
// operator needs fresh credit and limit readings, so those arms force one.
const shouldArmProbe = (
  framed: Result<OutboundHttpFramedResponse, HttpTransportFailure>,
): boolean => {
  if (!framed.ok) return false;
  if (framed.value.kind === 'ok') return true;
  return framed.value.kind === 'error-body'
    && (framed.value.head.status === 402 || framed.value.head.status === 403 || framed.value.head.status === 429);
};

export const experientialLabsArmProbesStage = defineStep({
  name: 'experiential-labs:arm-probes',
  services: service<UpstreamServices>(),
  request: {
    needs: { upstream: required<UpstreamSnapshot>() },
  },
  response: {
    needs: {
      'outbound.http.framed': required<Result<OutboundHttpFramedResponse, HttpTransportFailure>>(),
    },
  },
  execute: async (req, scope) => {
    const config = parseExperientialLabsConfigFromSnapshot(req.upstream);
    const res = await scope.next(req);
    if (shouldArmProbe(res['outbound.http.framed'])) {
      detachExperientialLabsProbe(req.upstream, config, scope);
    }
    return res;
  },
});
