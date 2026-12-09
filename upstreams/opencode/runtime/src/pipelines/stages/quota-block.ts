import { defineStep, required, service, type Err } from '@floway-dev/pipeline';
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
    const now = Date.now();
    const blocked = quotaBlocked(readOpencodeUpstreamState(fresh.state), now);
    if (blocked !== null) {
      return { response: syntheticRateLimit(blocked.reason, blocked.resetsAt, now) };
    }
    return await scope.next(req);
  },
});
