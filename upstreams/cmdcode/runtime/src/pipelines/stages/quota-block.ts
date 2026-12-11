import { assertCmdcodeUpstreamRecord, parseCmdcodeConfigFromSnapshot, type CmdcodeUpstreamConfig } from '../../config.ts';
import { refreshCmdcodeAccount } from '../../probe.ts';
import { defineStep, required, service, type Err, type StageScope } from '@floway-dev/pipeline';
import type { AnthropicErrorBodyEx } from '@floway-dev/protocols/anthropic-messages';
import { protocolError, type OperationError, type UpstreamServices, type UpstreamSnapshot } from '@floway-dev/upstream';
import { readCmdcodeUpstreamState, type CmdcodeUpstreamState } from '@floway-dev/upstream-cmdcode-shared';

const windowResetPassed = (resetAt: string | null, now: number): boolean =>
  resetAt !== null && new Date(resetAt).getTime() <= now;

// A window that the upstream marked exceeded blocks until its reset instant (or
// indefinitely when the upstream did not date the reset).
const quotaBlocked = (state: CmdcodeUpstreamState, now: number): { reason: string; resetAt: string | null } | null => {
  const snapshot = state.quota?.data;
  if (snapshot === undefined) return null;
  for (const [label, window] of [['five-hour', snapshot.fiveHour], ['daily', snapshot.daily], ['weekly', snapshot.weekly]] as const) {
    if (!window?.exceeded) continue;
    if (windowResetPassed(window.resetAt, now)) continue;
    return { reason: `Command Code ${label} quota exceeded`, resetAt: window.resetAt };
  }
  if (snapshot.exceeded !== null && snapshot.exceeded !== '') {
    return { reason: `Command Code quota exceeded (${snapshot.exceeded})`, resetAt: null };
  }
  return null;
};

// Command Code has no quota header on /v1/generate: the windows only exist on
// the billing endpoints. The reference gateway polls them every five minutes,
// so a served request arms a throttled background refresh when the snapshot is
// older than that. A failed attempt backs off for a minute instead of retrying
// on every request.
export const CMDCODE_QUOTA_PROBE_MIN_INTERVAL_MS = 5 * 60_000;
const CMDCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS = 60_000;
const quotaProbeAttempts = new Map<string, number>();

const detachCmdcodeQuotaProbe = (
  upstream: UpstreamSnapshot,
  config: CmdcodeUpstreamConfig,
  scope: Pick<StageScope<UpstreamServices>, 'detach'>,
): void => {
  if (upstream.id === '') return;
  scope.detach(async (services, log) => {
    const saved = await services.repo.upstreams.getById(upstream.id);
    if (saved === null || saved.version !== upstream.version) return;
    const savedConfig = assertCmdcodeUpstreamRecord(saved).config;
    if (savedConfig.apiKey !== config.apiKey) return;

    const state = readCmdcodeUpstreamState(saved.state);
    const now = Date.now();
    if (state.quota !== null && now - state.quota.fetchedAt < CMDCODE_QUOTA_PROBE_MIN_INTERVAL_MS) return;
    if (now - (quotaProbeAttempts.get(upstream.id) ?? 0) < CMDCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS) return;
    quotaProbeAttempts.set(upstream.id, now);
    try {
      await refreshCmdcodeAccount(upstream.id, config, services.http.fetcher(upstream), services.repo);
    } catch (error) {
      log.warn(`Failed to refresh Command Code quota for ${upstream.id}`, { error });
    }
  });
};

const syntheticRateLimit = (reason: string, resetAt: string | null, now: number): Err<OperationError<AnthropicErrorBodyEx>> => {
  const retryAfter = resetAt === null
    ? 60
    : Math.max(0, Math.ceil((new Date(resetAt).getTime() - now) / 1000));
  return protocolError(
    429,
    { type: 'error', error: { type: 'rate_limit_error', message: reason } },
    [['retry-after', String(retryAfter)]],
  );
};

// Reads fresh quota state once per request and short-circuits generation
// with a synthetic 429 while the account's cached snapshot says a window is
// exceeded, mirroring the fork provider's pre-flight gate.
export const cmdcodeQuotaBlockStage = defineStep({
  name: 'cmdcode:anthropic-messages:quota-block',
  services: service<UpstreamServices>(),
  request: {
    needs: {
      upstream: required<UpstreamSnapshot>(),
    },
  },
  shortCircuit: {
    response: required<Err<OperationError<AnthropicErrorBodyEx>>>(),
  },
  execute: async (req, scope) => {
    const fresh = await scope.services.repo.upstreams.getById(req.upstream.id);
    if (!fresh) throw new Error(`Command Code upstream ${req.upstream.id} disappeared mid-request`);
    detachCmdcodeQuotaProbe(req.upstream, parseCmdcodeConfigFromSnapshot(req.upstream), scope);
    const now = Date.now();
    const blocked = quotaBlocked(readCmdcodeUpstreamState(fresh.state), now);
    if (blocked !== null) {
      return { response: syntheticRateLimit(blocked.reason, blocked.resetAt, now) };
    }
    return await scope.next(req);
  },
});
