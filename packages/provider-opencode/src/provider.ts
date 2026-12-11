import { assertOpencodeUpstreamRecord, type OpencodeUpstreamConfig } from './config.ts';
import { OPENCODE_DEFAULT_FLAGS } from './defaults.ts';
import { opencodeFetchChatCompletions } from './fetch.ts';
import { fetchOpencodeCatalog, opencodeRawToProviderModel } from './models.ts';
import { fetchOpencodeQuota, OpencodeApiKeyRejectedError } from './quota.ts';
import { readOpencodeUpstreamState, type OpencodeQuotaEntry, type OpencodeUpstreamState } from './state.ts';
import { parseOpenAIChatCompletionsStream, type OpenAIChatCompletionsStreamEvent } from '@floway-dev/protocols/openai-chat-completions';
import {
  getProviderRepo,
  jsonRequestBody,
  resolveEffectiveFlags,
  runScheduledUsageRefresh,
  sha256JsonHex,
  streamingProviderCall,
  type Fetcher,
  type Provider,
  type ProviderInstance,
  type ProviderModule,
  type ProviderScheduledOptions,
  type ProviderStreamResult,
  type UpstreamRecord,
} from '@floway-dev/provider';

const INBOUND_HEADER_ALLOWLIST = ['content-type', 'accept', 'x-session-id'] as const;

const rejectUnsupported = (capability: string) => (): Promise<never> =>
  Promise.reject(new Error(`OpenCode provider does not implement ${capability}`));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstUserText = (body: { messages?: readonly { role?: string; content?: unknown }[] }): string => {
  for (const message of body.messages ?? []) {
    if (message.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content;
    if (!Array.isArray(message.content)) continue;
    return message.content
      .map(part => isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '')
      .filter(Boolean)
      .join('\n');
  }
  return '';
};

// Conversation affinity: an explicit client session wins; otherwise a stable
// hash of the upstream, model and first user turn keeps multi-turn requests on
// one upstream session without coupling unrelated conversations.
const sessionSeed = (record: UpstreamRecord, model: string, body: { user?: string | null; messages?: readonly { role?: string; content?: unknown }[] }): string => {
  const user = typeof body.user === 'string' && body.user !== '' ? `user:${body.user}` : firstUserText(body);
  return `${record.id}:${model}:${user}:${sha256JsonHex(user, 'opencode-affinity:').slice(0, 12)}`;
};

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

const syntheticRateLimit = (reason: string, resetsAt: string, now: number): Response => {
  const retryAfter = Math.max(0, Math.ceil((Date.parse(resetsAt) - now) / 1000));
  return new Response(JSON.stringify({
    error: { message: reason, type: 'rate_limit_error', code: 'rate_limit_exceeded' },
  }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': String(retryAfter) },
  });
};

const persistQuota = async (upstreamId: string, entry: OpencodeQuotaEntry): Promise<void> => {
  await getProviderRepo().upstreams.saveState(upstreamId, current => {
    const state = readOpencodeUpstreamState(current);
    return { ...state, quota: entry };
  });
};

const refreshQuota = async (record: UpstreamRecord, config: OpencodeUpstreamConfig, fetcher: Fetcher): Promise<void> => {
  const entry = await fetchOpencodeQuota(config, fetcher);
  await persistQuota(record.id, entry);
};

// /v1/chat/completions carries no quota header; the windows live on
// /v1/usage. A served request arms a throttled background refresh when the
// snapshot is older than the reference gateway's one-minute cache.
export const OPENCODE_QUOTA_PROBE_MIN_INTERVAL_MS = 60_000;
const OPENCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS = 60_000;
const quotaProbeAttempts = new Map<string, number>();

const scheduleOpencodeQuotaProbe = (
  record: UpstreamRecord,
  config: OpencodeUpstreamConfig,
  state: OpencodeUpstreamState,
  fetcher: Fetcher,
  waitUntil: (promise: Promise<unknown>) => void,
): void => {
  const now = Date.now();
  if (state.quota !== null && now - state.quota.fetchedAt < OPENCODE_QUOTA_PROBE_MIN_INTERVAL_MS) return;
  if (now - (quotaProbeAttempts.get(record.id) ?? 0) < OPENCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS) return;
  quotaProbeAttempts.set(record.id, now);
  waitUntil(refreshQuota(record, config, fetcher).catch(error => {
    console.warn(`Failed to refresh OpenCode quota for ${record.id}:`, error);
  }));
};

export const runOpencodeScheduledTask = async (record: UpstreamRecord, options: ProviderScheduledOptions): Promise<void> => {
  const config = assertOpencodeUpstreamRecord(record).config;
  const state = readOpencodeUpstreamState(record.state);
  await runScheduledUsageRefresh(record, options, state.quota?.fetchedAt ?? null, async (fresh, fetcher) => {
    await refreshQuota(fresh, config, fetcher);
  });
};

export const createOpencodeProvider = (record: UpstreamRecord): Provider => {
  const config = assertOpencodeUpstreamRecord(record).config;
  const enabledFlags = resolveEffectiveFlags([OPENCODE_DEFAULT_FLAGS, record.flagOverrides]);

  const instance: ProviderInstance = {
    runScheduledTask: options => runOpencodeScheduledTask(record, options),
    getProvidedModels: async fetcher => {
      const raw = await fetchOpencodeCatalog(config, fetcher);
      return raw.map(model => opencodeRawToProviderModel(model, enabledFlags));
    },
    callAlphaSearch: rejectUnsupported('callAlphaSearch'),
    callOpenAICompletions: rejectUnsupported('callOpenAICompletions'),
    callOpenAIChatCompletions: async (model, body, signal, opts): Promise<ProviderStreamResult<OpenAIChatCompletionsStreamEvent>> => {
      const upstreamModelId = typeof model.providerData === 'string' ? model.providerData : model.id;
      const now = Date.now();
      const state = readOpencodeUpstreamState(record.state);
      scheduleOpencodeQuotaProbe(record, config, state, opts.fetcher, opts.waitUntil);
      const blocked = quotaBlocked(state, now);
      if (blocked !== null) {
        return { ok: false, modelKey: model.id, response: syntheticRateLimit(blocked.reason, blocked.resetsAt, now) };
      }
      const seed = sessionSeed(record, upstreamModelId, body);
      return await streamingProviderCall(
        opencodeFetchChatCompletions(
          config,
          { method: 'POST', body: jsonRequestBody({ ...body, model: upstreamModelId, stream: true }), signal },
          { sessionSeed: seed, fetcher: opts.fetcher, wrapUpstreamCall: opts.wrapUpstreamCall },
        ),
        parseOpenAIChatCompletionsStream,
        upstreamModelId,
        signal,
      );
    },
    callOpenAIResponses: rejectUnsupported('callOpenAIResponses'),
    callAnthropicMessages: rejectUnsupported('callAnthropicMessages'),
    callAnthropicMessagesCountTokens: rejectUnsupported('callAnthropicMessagesCountTokens'),
    callOpenAIEmbeddings: rejectUnsupported('callOpenAIEmbeddings'),
    callOpenAIImagesGenerations: rejectUnsupported('callOpenAIImagesGenerations'),
    callOpenAIImagesEdits: rejectUnsupported('callOpenAIImagesEdits'),
    callOpenAIAudioTranscriptions: rejectUnsupported('callOpenAIAudioTranscriptions'),
    callRerank: rejectUnsupported('callRerank'),
    callDecision: rejectUnsupported('callDecision'),
  };

  return {
    upstreamId: record.id,
    kind: 'opencode',
    name: record.name,
    inboundHeaderAllowlist: INBOUND_HEADER_ALLOWLIST,
    modelFilterMode: record.modelFilterMode,
    disabledPublicModelIds: record.disabledPublicModelIds,
    enabledPublicModelIds: record.enabledPublicModelIds,
    modelPrefix: record.modelPrefix,
    modelsCache: record.modelsCache,
    instance,
  };
};

export const opencodeProviderModule: ProviderModule = {
  create: createOpencodeProvider,
  defaultFlags: OPENCODE_DEFAULT_FLAGS,
};

export { OpencodeApiKeyRejectedError };
