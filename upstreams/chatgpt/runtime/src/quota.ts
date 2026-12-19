import { findChatGPTAccountIndex, readChatGPTUpstreamState, replaceChatGPTAccount, type ChatGPTQuotaSnapshot, type ChatGPTQuotaSnapshotEntryMap, type ChatGPTQuotaSnapshotMap } from './state.ts';
import { recordUpstreamMetrics, type UpstreamRuntimeRepo, type UpstreamStateRepo } from '@floway-dev/upstream';
import { isUnsafeObjectKey, chatgptMetrics } from '@floway-dev/upstream-chatgpt-shared';

export const CHATGPT_QUOTA_UNKNOWN_ACTIVE_LIMIT = 'unknown';

export const chatgptQuotaActiveLimitKey = (snapshot: ChatGPTQuotaSnapshot): string => {
  const key = snapshot.active_limit?.trim();
  return key && !isUnsafeObjectKey(key) ? key : CHATGPT_QUOTA_UNKNOWN_ACTIVE_LIMIT;
};

// Each window has independent usage and optional reset metadata.
// https://github.com/openai/codex/blob/602d2add6e6df7e2c301c0507434b02a7463337d/codex-rs/codex-api/src/rate_limits.rs
// This is the latest KNOWN timed quota restriction, not a recovery guarantee:
// an exhausted window without a reset remains in the snapshot but cannot date it.
const chatgptQuotaRestrictionUntil = (snapshot: ChatGPTQuotaSnapshot): string | undefined => {
  const horizons = [
    [snapshot.primary_used_percent, snapshot.primary_reset_after_at],
    [snapshot.secondary_used_percent, snapshot.secondary_reset_after_at],
  ] as const;
  const resets = horizons.flatMap(([used, reset]) => {
    if (used === undefined || !Number.isFinite(used) || used < 100 || reset === undefined) return [];
    const instant = Date.parse(reset);
    return Number.isFinite(instant) && instant > 0 ? [instant] : [];
  });
  return resets.length > 0 ? new Date(Math.max(...resets)).toISOString() : undefined;
};

const projectChatGPTQuota = (snapshot: ChatGPTQuotaSnapshot): ChatGPTQuotaSnapshot => {
  if (snapshot.ratelimited_until === undefined) return snapshot;
  const { ratelimited_until: _legacyUntil, ...reading } = snapshot;
  const until = chatgptQuotaRestrictionUntil(reading);
  return until === undefined ? reading : { ...reading, ratelimited_until: until };
};

interface ParseChatGPTQuotaOptions {
  now: Date;
  isRateLimited: boolean;
}

export const parseChatGPTQuotaHeaders = (headers: Headers, options: ParseChatGPTQuotaOptions): ChatGPTQuotaSnapshot => {
  const snapshot: ChatGPTQuotaSnapshot = { observed_at: options.now.toISOString() };

  const readString = (header: string): string | undefined => {
    const v = headers.get(header);
    if (v === null) return undefined;
    const trimmed = v.trim();
    return trimmed === '' ? undefined : trimmed;
  };
  const readNumber = (header: string): number | undefined => {
    const v = headers.get(header);
    if (v === null) return undefined;
    // Blank rather than absent is how this backend reports a field that does
    // not apply -- a plan with no secondary window, an account with no credit
    // balance -- and `Number('')` is 0, which would render as a confident zero.
    if (v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const readBool = (header: string): boolean | undefined => {
    const v = headers.get(header);
    if (v === null) return undefined;
    const lower = v.toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
    return undefined;
  };
  // Upstream renamed this reading on 2025-10-17: `-reset-at` states the instant
  // outright, where `-reset-after-seconds` states the offset from receipt. Both
  // are still sent, and a capture from 2025-09 carries only the offset, so the
  // rename added a header rather than replacing one. The instant is preferred
  // and the offset is the fallback, which is the shape the third-party clients
  // that read both settled on -- and which keeps this working on the day the
  // offset stops being sent.
  // https://github.com/openai/codex/commit/0e08dd605
  //
  // Zero and blank both mean "this plan has no such window" rather than "it
  // resets now": a capture pairs a blank `-reset-at` with a zero
  // `-reset-after-seconds` on a plan whose secondary window is 0 minutes wide.
  const resetInstant = (prefix: string): string | undefined => {
    const at = headers.get(`${prefix}-reset-at`)?.trim();
    if (at !== undefined && at !== '') {
      const epochSeconds = Number(at);
      // Epoch seconds today; RFC 3339 in builds from the three days after the
      // header landed, which is why clients that read it accept both.
      const instant = Number.isFinite(epochSeconds) ? epochSeconds * 1000 : Date.parse(at);
      if (Number.isFinite(instant) && instant > 0) return new Date(instant).toISOString();
    }
    const after = headers.get(`${prefix}-reset-after-seconds`)?.trim();
    if (after === undefined || after === '') return undefined;
    const seconds = Number(after);
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    return new Date(options.now.getTime() + seconds * 1000).toISOString();
  };

  const activeLimit = readString('x-codex-active-limit');
  if (activeLimit !== undefined) snapshot.active_limit = activeLimit;
  const planType = readString('x-codex-plan-type');
  if (planType !== undefined) snapshot.plan_type = planType;
  const primaryUsedPercent = readNumber('x-codex-primary-used-percent');
  if (primaryUsedPercent !== undefined) snapshot.primary_used_percent = primaryUsedPercent;
  const primaryWindowMinutes = readNumber('x-codex-primary-window-minutes');
  if (primaryWindowMinutes !== undefined) snapshot.primary_window_minutes = primaryWindowMinutes;
  const primaryResetAfterAt = resetInstant('x-codex-primary');
  if (primaryResetAfterAt !== undefined) snapshot.primary_reset_after_at = primaryResetAfterAt;
  const secondaryUsedPercent = readNumber('x-codex-secondary-used-percent');
  if (secondaryUsedPercent !== undefined) snapshot.secondary_used_percent = secondaryUsedPercent;
  const secondaryWindowMinutes = readNumber('x-codex-secondary-window-minutes');
  if (secondaryWindowMinutes !== undefined) snapshot.secondary_window_minutes = secondaryWindowMinutes;
  const secondaryResetAfterAt = resetInstant('x-codex-secondary');
  if (secondaryResetAfterAt !== undefined) snapshot.secondary_reset_after_at = secondaryResetAfterAt;
  const creditsHasCredits = readBool('x-codex-credits-has-credits');
  if (creditsHasCredits !== undefined) snapshot.credits_has_credits = creditsHasCredits;
  const creditsBalance = readNumber('x-codex-credits-balance');
  if (creditsBalance !== undefined) snapshot.credits_balance = creditsBalance;

  if (options.isRateLimited) {
    const until = chatgptQuotaRestrictionUntil(snapshot);
    if (until !== undefined) snapshot.ratelimited_until = until;
  }

  return snapshot;
};

export const hasChatGPTQuotaReading = (snapshot: ChatGPTQuotaSnapshot): boolean => {
  const { observed_at: _observationTime, ...reading } = snapshot;
  return Object.keys(reading).length > 0;
};

export type ChatGPTCapacityReservations = Readonly<Record<string, {
  readonly primary?: number;
  readonly secondary?: number;
}>>;

export interface ChatGPTCapacityReservationBlock {
  // Latest known reset among the blocking windows, or null when a blocking
  // window has no usable future reset and therefore cannot promise recovery.
  readonly resetAt: string | null;
}

type QuotaWindowBlock = 'none' | 'unknown-reset' | { readonly resetMs: number };

// ChatGPT can reset a quota window earlier than the reset instant reported in
// the last observation, and its usage endpoint can keep showing the stale
// reading until another inference runs. Let a blocked upstream admit one probe
// request after an observation is this old, so the response's quota headers can
// replace it. One probe per interval keeps reserved capacity bounded while the
// reservation is genuinely still active.
export const CHATGPT_CAPACITY_RESERVATION_PROBE_INTERVAL_MS = 5 * 60 * 1000;

interface CapacityReservationEvaluation {
  readonly resetAt: string | null;
  // Latest observation time among the limit buckets contributing to the block.
  // A probe is due only once every blocking bucket is stale.
  readonly latestFetchedAt: number;
}

// A configured positive reserve protects the remaining percentage below it:
// strict `remaining > reserve` allows the window, so equality blocks. A
// zero-length window is absent even when it carries a percentage. Readings with
// no finite used percentage are unknown and ignored. A reset at or before now
// has passed, so the old reading is expired and ignored. A blocking window with
// no usable future reset still blocks, but cannot contribute a Retry-After.
const quotaWindowBlock = (
  usedPercent: unknown,
  windowMinutes: unknown,
  resetAfterAt: unknown,
  reserve: unknown,
  nowMs: number,
): QuotaWindowBlock => {
  if (typeof reserve !== 'number' || !Number.isFinite(reserve) || reserve <= 0) return 'none';
  if (typeof windowMinutes === 'number' && !(windowMinutes > 0)) return 'none';
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) return 'none';
  if (100 - usedPercent > reserve) return 'none';

  const resetMs = typeof resetAfterAt === 'string' ? Date.parse(resetAfterAt) : Number.NaN;
  if (!Number.isFinite(resetMs) || resetMs <= 0) return 'unknown-reset';
  return resetMs > nowMs ? { resetMs } : 'none';
};

const evaluateChatGPTCapacityReservation = (
  snapshots: ChatGPTQuotaSnapshotEntryMap | null | undefined,
  reservations: ChatGPTCapacityReservations | undefined,
  now: Date,
): CapacityReservationEvaluation | null => {
  if (snapshots === null || snapshots === undefined || reservations === undefined) return null;
  const nowMs = now.getTime();
  let blocked = false;
  let hasUnknownReset = false;
  let latestResetMs = Number.NEGATIVE_INFINITY;
  let latestFetchedAt = Number.NEGATIVE_INFINITY;

  for (const [limit, reservation] of Object.entries(reservations)) {
    if (reservation === null || typeof reservation !== 'object') continue;
    const entry = snapshots[limit];
    if (entry === undefined || entry === null || typeof entry !== 'object') continue;
    const snapshot = entry.data;
    if (snapshot === null || typeof snapshot !== 'object') continue;

    let bucketBlocked = false;
    for (const window of [
      quotaWindowBlock(
        snapshot.primary_used_percent,
        snapshot.primary_window_minutes,
        snapshot.primary_reset_after_at,
        reservation.primary,
        nowMs,
      ),
      quotaWindowBlock(
        snapshot.secondary_used_percent,
        snapshot.secondary_window_minutes,
        snapshot.secondary_reset_after_at,
        reservation.secondary,
        nowMs,
      ),
    ]) {
      if (window === 'none') continue;
      blocked = true;
      bucketBlocked = true;
      if (window === 'unknown-reset') {
        hasUnknownReset = true;
      } else if (window.resetMs > latestResetMs) {
        latestResetMs = window.resetMs;
      }
    }
    if (bucketBlocked && entry.fetchedAt > latestFetchedAt) latestFetchedAt = entry.fetchedAt;
  }

  if (!blocked) return null;
  const resetAt = !hasUnknownReset && Number.isFinite(latestResetMs)
    ? new Date(latestResetMs).toISOString()
    : null;
  return { resetAt, latestFetchedAt };
};

// Returns a block when any configured limit bucket has a window whose remaining
// percentage is at or below its positive reserve. A matching reading of any
// configured bucket blocks every operation through this upstream because
// preflight has no response header naming the active limit. The conservative
// latest known reset is carried when every blocking window is dated; an
// undated blocking window keeps the request blocked without Retry-After.
export const chatgptCapacityReservationBlock = (
  snapshots: ChatGPTQuotaSnapshotEntryMap | null | undefined,
  reservations: ChatGPTCapacityReservations | undefined,
  now: Date,
): ChatGPTCapacityReservationBlock | null => {
  const evaluation = evaluateChatGPTCapacityReservation(snapshots, reservations, now);
  return evaluation === null ? null : { resetAt: evaluation.resetAt };
};

// True when a reservation block is based only on observations old enough that
// an early server-side reset may have invalidated them.
export const chatgptCapacityReservationProbeDue = (
  snapshots: ChatGPTQuotaSnapshotEntryMap | null | undefined,
  reservations: ChatGPTCapacityReservations | undefined,
  now: Date,
): boolean => {
  const evaluation = evaluateChatGPTCapacityReservation(snapshots, reservations, now);
  return evaluation !== null
    && now.getTime() - evaluation.latestFetchedAt >= CHATGPT_CAPACITY_RESERVATION_PROBE_INTERVAL_MS;
};

// Atomically admits at most one stale-reservation probe per interval. A
// concurrent request replaying against the winning state sees its probe
// timestamp and remains blocked.
export const claimChatGPTCapacityReservationProbe = async (
  repo: UpstreamStateRepo,
  upstreamId: string,
  accountId: string | null,
  reservations: ChatGPTCapacityReservations,
  now: Date,
): Promise<boolean> => {
  let claimed = false;
  await repo.saveState(upstreamId, current => {
    const state = readChatGPTUpstreamState(current);
    const idx = findChatGPTAccountIndex(state, accountId);
    if (idx < 0) {
      throw new Error(`claimChatGPTCapacityReservationProbe: ChatGPT account ${accountId} not found in upstream ${upstreamId}`);
    }
    const account = state.accounts[idx];
    const nowMs = now.getTime();
    const lastProbeAt = account.capacityReservationProbeAt;
    if (!chatgptCapacityReservationProbeDue(account.quotaSnapshot, reservations, now)
      || (lastProbeAt !== undefined && nowMs - lastProbeAt < CHATGPT_CAPACITY_RESERVATION_PROBE_INTERVAL_MS)) {
      claimed = false;
      return current;
    }
    claimed = true;
    return replaceChatGPTAccount(state, idx, account => ({
      ...account,
      capacityReservationProbeAt: nowMs,
    }));
  });
  return claimed;
};

// Every quota snapshot this account has observed, keyed by active limit.
//
// Readings stay stored without a dashboard TTL so the age remains visible.
// Any traffic on the upstream replaces the matching slot; only the dashboard
// needs the legacy-expiry projection. The capacity-reservation gate bounds a
// stale block with a periodic probe lease rather than treating a future reset
// as authoritative forever.
export const getChatGPTQuota = async (
  repo: UpstreamStateRepo,
  upstreamId: string,
  accountId: string | null,
): Promise<ChatGPTQuotaSnapshotMap | null> => {
  const fresh = await repo.getById(upstreamId);
  if (!fresh) return null;
  const state = readChatGPTUpstreamState(fresh.state);
  const account = state.accounts.find(a => a.chatgptAccountId === accountId);
  const snapshots = account?.quotaSnapshot;
  if (!snapshots || Object.keys(snapshots).length === 0) return null;
  return Object.fromEntries(Object.entries(snapshots).map(([key, entry]) => [key, projectChatGPTQuota(entry.data)]));
};

export const putChatGPTQuota = async (
  repo: UpstreamRuntimeRepo,
  upstreamId: string,
  accountId: string | null,
  snapshot: ChatGPTQuotaSnapshot,
): Promise<void> => {
  const fetchedAt = Date.parse(snapshot.observed_at);
  await repo.upstreams.saveState(upstreamId, current => {
    const state = readChatGPTUpstreamState(current);
    const idx = findChatGPTAccountIndex(state, accountId);
    if (idx < 0) throw new Error(`putChatGPTQuota: ChatGPT account ${accountId} not found in upstream ${upstreamId}`);
    const key = chatgptQuotaActiveLimitKey(snapshot);
    const existing = state.accounts[idx].quotaSnapshot?.[key];
    // Detached captures can race and land out of order. Keep the newer
    // observation for this active-limit bucket instead of letting a late write
    // overwrite state preflight has already observed.
    if (existing !== undefined && existing.fetchedAt > fetchedAt) return current;
    return replaceChatGPTAccount(state, idx, account => ({
      ...account,
      quotaSnapshot: { ...account.quotaSnapshot ?? {}, [key]: { fetchedAt, data: snapshot } },
    }));
  });
  await recordUpstreamMetrics(repo, upstreamId, chatgptMetrics(snapshot), fetchedAt);
};

// A successful earned reset invalidates every locally observed window. Do not
// synthesize zeroes: OpenAI explicitly requires clients to refetch limits after
// redemption, and the next ChatGPT response will repopulate the same slot.
// https://github.com/openai/codex/blob/ac7634b9f73ec1bf96466be7a5869f0949d20b30/codex-rs/app-server/README.md#8-earned-rate-limit-resets-chatgpt
export const clearChatGPTQuota = async (
  repo: UpstreamStateRepo,
  upstreamId: string,
  accountId: string | null,
): Promise<void> => {
  await repo.saveState(upstreamId, current => {
    const state = readChatGPTUpstreamState(current);
    const idx = findChatGPTAccountIndex(state, accountId);
    if (idx < 0) throw new Error(`clearChatGPTQuota: ChatGPT account ${accountId} not found in upstream ${upstreamId}`);
    if (state.accounts[idx].quotaSnapshot === null) return current;
    return replaceChatGPTAccount(state, idx, account => ({ ...account, quotaSnapshot: null }));
  });
};
