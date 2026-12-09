import { defineStep, required, service, type Err } from '@floway-dev/pipeline';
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
    const now = Date.now();
    const blocked = quotaBlocked(readCmdcodeUpstreamState(fresh.state), now);
    if (blocked !== null) {
      return { response: syntheticRateLimit(blocked.reason, blocked.resetAt, now) };
    }
    return await scope.next(req);
  },
});
