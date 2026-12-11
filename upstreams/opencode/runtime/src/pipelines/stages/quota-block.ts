import { assertOpencodeUpstreamRecord, parseOpencodeConfigFromSnapshot, type OpencodeUpstreamConfig } from '../../config.ts';
import { refreshOpencodeQuota } from '../../probe.ts';
import { defineStep, required, service, type Err, type StageScope } from '@floway-dev/pipeline';
import type { OpenAIErrorBodyEx } from '@floway-dev/protocols/common';
import { protocolError, type OperationError, type UpstreamServices, type UpstreamSnapshot } from '@floway-dev/upstream';
import { readOpencodeUpstreamState, type OpencodeUpstreamState } from '@floway-dev/upstream-opencode-shared';

const windowResetPassed = (resetsAt: string, now: number): boolean => Date.parse(resetsAt) <= now;

// A Go-plan window marked rate-limited blocks until its reset instant. The
// windows are subscription-wide, so the first blocked one stops the request.
const quotaBlocked = (state: OpencodeUpstreamState, now: number): { reason: string; resetsAt: string } | null => {
  const snapshot = state.quota?.data;
  if (snapshot === undefined) return null;
  for (const [label, window] of [['rolling', snapshot.rolling], ['weekly', snapshot.weekly], ['monthly', snapshot.monthly]] as const) {
    if (window.status !== 'rate-limited') continue;
    if (windowResetPassed(window.resetsAt, now)) continue;
    return { reason: `OpenCode ${label} quota exceeded`, resetsAt: window.resetsAt };
  }
  return null;
};

// /v1/chat/completions carries no quota header; the windows live on
// /v1/usage. A served request arms a throttled background refresh when the
// snapshot is older than the reference gateway's one-minute cache.
export const OPENCODE_QUOTA_PROBE_MIN_INTERVAL_MS = 60_000;
const OPENCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS = 60_000;
const quotaProbeAttempts = new Map<string, number>();

const detachOpencodeQuotaProbe = (
  upstream: UpstreamSnapshot,
  config: OpencodeUpstreamConfig,
  scope: Pick<StageScope<UpstreamServices>, 'detach'>,
): void => {
  if (upstream.id === '') return;
  scope.detach(async (services, log) => {
    const saved = await services.repo.upstreams.getById(upstream.id);
    if (saved === null || saved.version !== upstream.version) return;
    const savedConfig = assertOpencodeUpstreamRecord(saved).config;
    if (savedConfig.apiKey !== config.apiKey) return;

    const state = readOpencodeUpstreamState(saved.state);
    const now = Date.now();
    if (state.quota !== null && now - state.quota.fetchedAt < OPENCODE_QUOTA_PROBE_MIN_INTERVAL_MS) return;
    if (now - (quotaProbeAttempts.get(upstream.id) ?? 0) < OPENCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS) return;
    quotaProbeAttempts.set(upstream.id, now);
    try {
      await refreshOpencodeQuota(upstream.id, config, services.http.fetcher(upstream), services.repo);
    } catch (error) {
      log.warn(`Failed to refresh OpenCode quota for ${upstream.id}`, { error });
    }
  });
};

const syntheticRateLimit = (reason: string, resetsAt: string, now: number): Err<OperationError<OpenAIErrorBodyEx>> => {
  const retryAfter = Math.max(0, Math.ceil((Date.parse(resetsAt) - now) / 1000));
  return protocolError(
    429,
    { error: { message: reason, type: 'rate_limit_error', code: 'rate_limit_exceeded' } },
    [['retry-after', String(retryAfter)]],
  );
};

// Reads fresh quota state once per request and short-circuits generation
// with a synthetic 429 while the account's cached snapshot says a window is
// rate-limited, mirroring the fork provider's pre-flight gate.
export const opencodeQuotaBlockStage = defineStep({
  name: 'opencode:openai-chat-completions:quota-block',
  services: service<UpstreamServices>(),
  request: {
    needs: {
      upstream: required<UpstreamSnapshot>(),
    },
  },
  shortCircuit: {
    response: required<Err<OperationError<OpenAIErrorBodyEx>>>(),
  },
  execute: async (req, scope) => {
    const fresh = await scope.services.repo.upstreams.getById(req.upstream.id);
    if (!fresh) throw new Error(`OpenCode upstream ${req.upstream.id} disappeared mid-request`);
    detachOpencodeQuotaProbe(req.upstream, parseOpencodeConfigFromSnapshot(req.upstream), scope);
    const now = Date.now();
    const blocked = quotaBlocked(readOpencodeUpstreamState(fresh.state), now);
    if (blocked !== null) {
      return { response: syntheticRateLimit(blocked.reason, blocked.resetsAt, now) };
    }
    return await scope.next(req);
  },
});
