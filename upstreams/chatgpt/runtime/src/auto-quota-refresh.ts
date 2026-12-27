import type { ChatGPTUpstreamRecord } from './config.ts';
import {
  CHATGPT_BACKEND_BASE,
  CHATGPT_OPENAI_RESPONSES_PATH,
} from './constants.ts';
import { fetchChatGPTCatalog, type ChatGPTRawModel } from './models.ts';
import { buildChatGPTOpenAIResponsesBody } from './pipelines/chat/openai-responses/lib/payload.ts';
import {
  buildChatGPTRequestIdentity,
  buildChatGPTTurnMetadataJson,
  buildCodexWireHeaders,
} from './pipelines/common/lib/codex-request.ts';
import { pricingForChatGPTPublicModelId } from './pricing.ts';
import { hasChatGPTQuotaReading, parseChatGPTQuotaHeaders, putChatGPTQuota } from './quota.ts';
import {
  findChatGPTAccountIndex,
  readChatGPTUpstreamState,
  replaceChatGPTAccount,
  type ChatGPTQuotaSnapshot,
} from './state.ts';
import type { Fetcher } from '@floway-dev/http';
import { headersToPlainEntries } from '@floway-dev/pipeline';
import type { UpstreamRuntimeRepo, UpstreamStateRepo } from '@floway-dev/upstream';

export const DEFAULT_CHATGPT_PRIMARY_WINDOW_MS = 5 * 60 * 60 * 1000;
export const DEFAULT_CHATGPT_SECONDARY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const CHATGPT_AUTO_QUOTA_REFRESH_PROMPT = "echo 'hi'";
const CHATGPT_AUTO_QUOTA_REFRESH_INSTRUCTIONS = 'Reply with the requested minimal output.';
const LOWEST_REASONING_EFFORT_ORDER = ['none', 'minimal', 'low'] as const;

export interface ChatGPTAutoQuotaRefreshTriggers {
  readonly primary: boolean;
  readonly secondary: boolean;
}

const isWindowPresent = (windowMinutes: number | undefined): boolean =>
  windowMinutes === undefined || (Number.isFinite(windowMinutes) && windowMinutes > 0);

const isWindowExhausted = (
  usedPercent: number | undefined,
  windowMinutes: number | undefined,
  resetAfterAt: string | undefined,
  nowMs: number,
): boolean => {
  if (!isWindowPresent(windowMinutes)) return false;
  if (usedPercent === undefined || !Number.isFinite(usedPercent) || usedPercent < 100) return false;
  const resetMs = resetAfterAt === undefined ? Number.NaN : Date.parse(resetAfterAt);
  // An undated exhausted window or one resetting in the future blocks a ping
  // because sending inference would only receive 429.
  return !Number.isFinite(resetMs) || resetMs <= 0 || resetMs > nowMs;
};

const isWindowIdleOrExpired = (
  usedPercent: number | undefined,
  windowMinutes: number | undefined,
  resetAfterAt: string | undefined,
  nowMs: number,
): boolean => {
  if (!isWindowPresent(windowMinutes)) return false;
  if (resetAfterAt !== undefined) {
    const resetMs = Date.parse(resetAfterAt);
    if (Number.isFinite(resetMs) && resetMs > 0 && resetMs <= nowMs) return true;
  }
  return usedPercent === 0;
};

// Evaluates which quota windows are ready for an auto-refresh wake-up ping.
// If either present window is currently exhausted, neither can be refreshed.
export const getChatGPTAutoQuotaRefreshTriggers = (
  snapshot: ChatGPTQuotaSnapshot | undefined,
  nowMs: number,
): ChatGPTAutoQuotaRefreshTriggers => {
  if (snapshot === undefined) return { primary: false, secondary: false };
  if (
    isWindowExhausted(snapshot.primary_used_percent, snapshot.primary_window_minutes, snapshot.primary_reset_after_at, nowMs)
    || isWindowExhausted(snapshot.secondary_used_percent, snapshot.secondary_window_minutes, snapshot.secondary_reset_after_at, nowMs)
  ) {
    return { primary: false, secondary: false };
  }
  return {
    primary: isWindowIdleOrExpired(snapshot.primary_used_percent, snapshot.primary_window_minutes, snapshot.primary_reset_after_at, nowMs),
    secondary: isWindowIdleOrExpired(snapshot.secondary_used_percent, snapshot.secondary_window_minutes, snapshot.secondary_reset_after_at, nowMs),
  };
};

export const shouldTriggerChatGPTAutoQuotaRefresh = (
  snapshot: ChatGPTQuotaSnapshot | undefined,
  nowMs: number,
): boolean => {
  const triggers = getChatGPTAutoQuotaRefreshTriggers(snapshot, nowMs);
  return triggers.primary || triggers.secondary;
};

export const autoQuotaRefreshCooldownMs = (snapshot: ChatGPTQuotaSnapshot | undefined): number => {
  const minutes = snapshot?.primary_window_minutes;
  if (minutes !== undefined && Number.isFinite(minutes) && minutes > 0) {
    return minutes * 60_000;
  }
  return DEFAULT_CHATGPT_PRIMARY_WINDOW_MS;
};

export const autoQuotaRefreshSecondaryCooldownMs = (snapshot: ChatGPTQuotaSnapshot | undefined): number => {
  const minutes = snapshot?.secondary_window_minutes;
  if (minutes !== undefined && Number.isFinite(minutes) && minutes > 0) {
    return minutes * 60_000;
  }
  return DEFAULT_CHATGPT_SECONDARY_WINDOW_MS;
};

// Base input+output token cost used to rank catalog models when the operator
// has not pinned an explicit model ID. Unpriced models sort after priced ones
// by context window and slug so the smallest known model is always preferred.
const modelBaseCostScore = (modelId: string): number | null => {
  const pricing = pricingForChatGPTPublicModelId(modelId);
  if (pricing === null) return null;
  const base = pricing.entries.find(entry => entry.selector === undefined);
  if (base === undefined) return null;
  const input = Number(base.rates.input_tokens ?? 0);
  const output = Number(base.rates.output_tokens ?? 0);
  const total = input + output;
  return Number.isFinite(total) ? total : null;
};

export const selectSmallestChatGPTModel = (models: readonly ChatGPTRawModel[]): ChatGPTRawModel => {
  if (models.length === 0) {
    throw new Error('ChatGPT /codex/models returned no models for auto quota refresh');
  }
  return [...models].toSorted((left, right) => {
    const leftCost = modelBaseCostScore(left.id);
    const rightCost = modelBaseCostScore(right.id);
    if (leftCost !== null && rightCost !== null && leftCost !== rightCost) return leftCost - rightCost;
    if (leftCost !== null && rightCost === null) return -1;
    if (leftCost === null && rightCost !== null) return 1;
    if (left.context_window !== right.context_window) return left.context_window - right.context_window;
    return left.id.localeCompare(right.id);
  })[0]!;
};

const pickLowestReasoningEffort = (efforts: readonly string[] | undefined): string | undefined => {
  if (efforts === undefined || efforts.length === 0) return undefined;
  for (const preferred of LOWEST_REASONING_EFFORT_ORDER) {
    if (efforts.includes(preferred)) return preferred;
  }
  return efforts[0];
};

// Atomically claims the auto-refresh lease before issuing the inference POST.
// Persisting the timestamp up front prevents concurrent ticks, errors, or
// integer-rounded 0% readings from sending repeated wake-up messages within
// the same quota window.
export const claimChatGPTAutoQuotaRefresh = async (
  repo: UpstreamStateRepo,
  upstreamId: string,
  accountId: string | null,
  now: Date,
): Promise<{ claimed: false } | { claimed: true; openaiDeviceId: string }> => {
  let result: { claimed: false } | { claimed: true; openaiDeviceId: string } = { claimed: false };
  const nowMs = now.getTime();
  await repo.saveState(upstreamId, current => {
    const state = readChatGPTUpstreamState(current);
    const idx = findChatGPTAccountIndex(state, accountId);
    if (idx < 0) {
      throw new Error(`claimChatGPTAutoQuotaRefresh: ChatGPT account ${accountId} not found in upstream ${upstreamId}`);
    }
    const account = state.accounts[idx]!;
    if (account.state !== 'active') {
      result = { claimed: false };
      return current;
    }
    const snapshot = account.quotaSnapshot?.codex?.data;
    const triggers = getChatGPTAutoQuotaRefreshTriggers(snapshot, nowMs);
    const claimPrimary = triggers.primary && (
      account.autoQuotaRefreshAt === undefined
      || nowMs - account.autoQuotaRefreshAt >= autoQuotaRefreshCooldownMs(snapshot)
    );
    const claimSecondary = triggers.secondary && (
      account.autoQuotaRefreshSecondaryAt === undefined
      || nowMs - account.autoQuotaRefreshSecondaryAt >= autoQuotaRefreshSecondaryCooldownMs(snapshot)
    );
    if (!claimPrimary && !claimSecondary) {
      result = { claimed: false };
      return current;
    }
    result = { claimed: true, openaiDeviceId: account.openaiDeviceId };
    return replaceChatGPTAccount(state, idx, entry => ({
      ...entry,
      ...(claimPrimary ? { autoQuotaRefreshAt: nowMs } : {}),
      ...(claimSecondary ? { autoQuotaRefreshSecondaryAt: nowMs } : {}),
    }));
  });
  return result;
};

export interface RunChatGPTAutoQuotaRefreshOptions {
  readonly record: ChatGPTUpstreamRecord;
  readonly repo: UpstreamRuntimeRepo;
  readonly fetcher: Fetcher;
  readonly accessToken: string;
  readonly accountId: string | null;
  readonly now: Date;
}

export const maybeRunChatGPTAutoQuotaRefresh = async (
  options: RunChatGPTAutoQuotaRefreshOptions,
): Promise<boolean> => {
  const settings = options.record.config.autoQuotaRefresh;
  if (!settings?.enabled) return false;

  const claim = await claimChatGPTAutoQuotaRefresh(
    options.repo.upstreams,
    options.record.id,
    options.accountId,
    options.now,
  );
  if (!claim.claimed) return false;

  let modelId: string;
  let responsesLite = false;
  let reasoningEffort: string | undefined;

  if (settings.model !== undefined) {
    modelId = settings.model;
  } else {
    const catalog = await fetchChatGPTCatalog({
      accessToken: options.accessToken,
      accountId: options.accountId,
      fetcher: options.fetcher,
    });
    const selected = selectSmallestChatGPTModel(catalog);
    modelId = selected.id;
    responsesLite = selected.use_responses_lite ?? false;
    reasoningEffort = pickLowestReasoningEffort(selected.reasoning_efforts);
  }

  const input = [{
    type: 'message' as const,
    role: 'user' as const,
    content: [{ type: 'input_text' as const, text: CHATGPT_AUTO_QUOTA_REFRESH_PROMPT }],
  }];
  const identity = buildChatGPTRequestIdentity({
    headers: [],
    openaiDeviceId: claim.openaiDeviceId,
    input,
    instructions: CHATGPT_AUTO_QUOTA_REFRESH_INSTRUCTIONS,
    clientMetadata: {},
    clientTurnMetadata: null,
  });
  const turnMetadata = buildChatGPTTurnMetadataJson(identity, { requestKind: 'turn' }, null);
  const wireHeaders = buildCodexWireHeaders({
    accept: 'text/event-stream',
    identity,
    turnMetadataJson: turnMetadata.header,
    responsesLite,
  });
  const headers = new Headers(headersToPlainEntries(wireHeaders));
  headers.set('authorization', `Bearer ${options.accessToken}`);
  if (options.accountId !== null) headers.set('chatgpt-account-id', options.accountId);

  const body = buildChatGPTOpenAIResponsesBody(
    {
      instructions: CHATGPT_AUTO_QUOTA_REFRESH_INSTRUCTIONS,
      input,
      ...(reasoningEffort === undefined ? {} : { reasoning: { effort: reasoningEffort } }),
    },
    modelId,
    identity,
    turnMetadata.body,
    {},
  );

  const response = await options.fetcher(`${CHATGPT_BACKEND_BASE}${CHATGPT_OPENAI_RESPONSES_PATH}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const quota = parseChatGPTQuotaHeaders(response.headers, {
    now: options.now,
    isRateLimited: response.status === 429,
  });
  if (hasChatGPTQuotaReading(quota)) {
    await putChatGPTQuota(options.repo, options.record.id, options.accountId, quota);
  }

  if (!response.ok) {
    throw new Error(`ChatGPT auto quota refresh returned ${response.status}: ${(await response.text()).slice(0, 256)}`);
  }
  await response.body?.cancel().catch(() => {});
  return true;
};
