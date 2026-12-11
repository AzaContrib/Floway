import { parseCmdcodeCallbackUrl, fetchCmdcodeAccountIdentity, type CmdcodeOAuthCallback } from './auth/oauth.ts';
import { assertCmdcodeUpstreamRecord, type CmdcodeUpstreamConfig } from './config.ts';
import { CMDCODE_DEFAULT_FLAGS } from './defaults.ts';
import { cmdcodeFetchGenerate } from './fetch.ts';
import { cmdcodeRawToProviderModel, fetchCmdcodeCatalog } from './models.ts';
import { fetchCmdcodeQuotaSnapshot } from './quota.ts';
import { anthropicMessagesToCmdcode } from './request.ts';
import { readCmdcodeUpstreamState, type CmdcodeQuotaEntry, type CmdcodeUpstreamState } from './state.ts';
import { parseCmdcodeStream } from './stream.ts';
import type { AnthropicMessagesStreamEventEx } from '@floway-dev/protocols/anthropic-messages';
import {
  getProviderRepo,
  jsonRequestBody,
  resolveEffectiveFlags,
  sha256JsonHex,
  runScheduledUsageRefresh,
  type Fetcher,
  type Provider,
  type ProviderInstance,
  type ProviderModule,
  type ProviderScheduledOptions,
  type ProviderStreamResult,
  type UpstreamRecord,
} from '@floway-dev/provider';

// The only inbound metadata a Command Code conversation needs is the sticky
// session id the operator's client may already send. Authorization and the
// CLI identity headers are provider-owned and never forwarded from the caller.
const INBOUND_HEADER_ALLOWLIST = ['content-type', 'accept', 'x-session-id'] as const;

const rejectUnsupported = (capability: string) => (): Promise<never> =>
  Promise.reject(new Error(`Command Code provider does not implement ${capability}`));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstUserText = (payload: { messages: readonly { role: string; content: unknown }[] }): string => {
  for (const message of payload.messages) {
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

// RFC 4122 UUID derived from a stable conversation prefix, so multi-turn turns
// of the same conversation reuse the upstream's cache affinity without
// colliding across unrelated conversations.
const conversationThreadId = (
  upstreamId: string,
  payload: { model?: string; system?: unknown; messages: readonly { role: string; content: unknown }[]; metadata?: { user_id?: string | null } },
): string => {
  const user = payload.metadata?.user_id;
  const seed = typeof user === 'string' && user !== ''
    ? `${upstreamId}:user:${user}`
    : `${upstreamId}:${payload.model ?? ''}:${firstUserText(payload)}`;
  const hex = sha256JsonHex(seed, 'cmdcode-session:').slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const joined = hex.join('');
  return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20)}`;
};

const platformName = (): string => {
  const candidate = (globalThis as { process?: { platform?: unknown } }).process?.platform;
  return typeof candidate === 'string' && candidate !== '' ? candidate : 'linux';
};

const anthropicErrorResponse = (status: number, type: string, message: string, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ type: 'error', error: { type, message } }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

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

const syntheticRateLimit = (reason: string, resetAt: string | null, now: number): Response => {
  const retryAfter = resetAt === null
    ? 60
    : Math.max(0, Math.ceil((new Date(resetAt).getTime() - now) / 1000));
  return anthropicErrorResponse(429, 'rate_limit_error', reason, { 'retry-after': String(retryAfter) });
};

const persistQuota = async (upstreamId: string, entry: CmdcodeQuotaEntry): Promise<void> => {
  await getProviderRepo().upstreams.saveState(upstreamId, current => {
    const state = readCmdcodeUpstreamState(current);
    return { ...state, quota: entry };
  });
};

const refreshCmdcodeAccount = async (record: UpstreamRecord, config: CmdcodeUpstreamConfig, fetcher: Fetcher): Promise<CmdcodeQuotaEntry> => {
  const entry = await fetchCmdcodeQuotaSnapshot({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetcher });
  await persistQuota(record.id, entry);
  const identity = await fetchCmdcodeAccountIdentity({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetcher });
  await getProviderRepo().upstreams.saveState(record.id, current => {
    const state = readCmdcodeUpstreamState(current);
    return { ...state, account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan } };
  });
  return entry;
};

// Command Code has no quota header on /v1/generate: the windows only exist on
// the billing endpoints. The reference gateway polls them every five minutes,
// so a served request arms a throttled background refresh when the snapshot is
// older than that. A failed attempt backs off for a minute instead of retrying
// on every request.
export const CMDCODE_QUOTA_PROBE_MIN_INTERVAL_MS = 5 * 60_000;
const CMDCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS = 60_000;
const quotaProbeAttempts = new Map<string, number>();

const scheduleCmdcodeQuotaProbe = (
  record: UpstreamRecord,
  config: CmdcodeUpstreamConfig,
  state: CmdcodeUpstreamState,
  fetcher: Fetcher,
  waitUntil: (promise: Promise<unknown>) => void,
): void => {
  const now = Date.now();
  if (state.quota !== null && now - state.quota.fetchedAt < CMDCODE_QUOTA_PROBE_MIN_INTERVAL_MS) return;
  if (now - (quotaProbeAttempts.get(record.id) ?? 0) < CMDCODE_QUOTA_PROBE_FAILURE_BACKOFF_MS) return;
  quotaProbeAttempts.set(record.id, now);
  waitUntil(refreshCmdcodeAccount(record, config, fetcher).catch(error => {
    console.warn(`Failed to refresh Command Code quota for ${record.id}:`, error);
  }));
};

export const runCmdcodeScheduledTask = async (record: UpstreamRecord, options: ProviderScheduledOptions): Promise<void> => {
  const config = assertCmdcodeUpstreamRecord(record).config;
  const state = readCmdcodeUpstreamState(record.state);
  await runScheduledUsageRefresh(record, options, state.quota?.fetchedAt ?? null, async (fresh, fetcher) => {
    await refreshCmdcodeAccount(fresh, config, fetcher);
  });
};

export const createCmdcodeProvider = (record: UpstreamRecord): Provider => {
  const config = assertCmdcodeUpstreamRecord(record).config;
  const enabledFlags = resolveEffectiveFlags([CMDCODE_DEFAULT_FLAGS, record.flagOverrides]);

  const instance: ProviderInstance = {
    runScheduledTask: options => runCmdcodeScheduledTask(record, options),
    getProvidedModels: async fetcher => {
      const raw = await fetchCmdcodeCatalog({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetcher });
      return raw.map(item => cmdcodeRawToProviderModel(item, enabledFlags));
    },
    callAlphaSearch: rejectUnsupported('callAlphaSearch'),
    callOpenAICompletions: rejectUnsupported('callOpenAICompletions'),
    callOpenAIChatCompletions: rejectUnsupported('callOpenAIChatCompletions'),
    callOpenAIResponses: rejectUnsupported('callOpenAIResponses'),
    callOpenAIEmbeddings: rejectUnsupported('callOpenAIEmbeddings'),
    callOpenAIImagesGenerations: rejectUnsupported('callOpenAIImagesGenerations'),
    callOpenAIImagesEdits: rejectUnsupported('callOpenAIImagesEdits'),
    callOpenAIAudioTranscriptions: rejectUnsupported('callOpenAIAudioTranscriptions'),
    callRerank: rejectUnsupported('callRerank'),
    callDecision: rejectUnsupported('callDecision'),
    callAnthropicMessagesCountTokens: rejectUnsupported('callAnthropicMessagesCountTokens'),

    callAnthropicMessages: async (model, body, signal, opts): Promise<ProviderStreamResult<AnthropicMessagesStreamEventEx>> => {
      const upstreamModelId = typeof model.providerData === 'string' ? model.providerData : model.id;
      const now = Date.now();
      const state = readCmdcodeUpstreamState(record.state);
      scheduleCmdcodeQuotaProbe(record, config, state, opts.fetcher, opts.waitUntil);
      const blocked = quotaBlocked(state, now);
      if (blocked !== null) {
        return { ok: false, modelKey: model.id, response: syntheticRateLimit(blocked.reason, blocked.resetAt, now) };
      }

      const threadId = conversationThreadId(record.id, { ...body, model: upstreamModelId });
      const wire = anthropicMessagesToCmdcode({
        payload: { ...body, model: upstreamModelId },
        model: upstreamModelId,
        threadId,
        date: new Date(now).toISOString().slice(0, 10),
        environment: platformName(),
      });

      const response = await cmdcodeFetchGenerate(
        config,
        { method: 'POST', body: jsonRequestBody(wire), signal },
        { ...opts, sessionId: threadId },
      );
      if (!response.ok || response.body === null) {
        return { ok: false, modelKey: model.id, response };
      }
      return {
        ok: true,
        modelKey: model.id,
        headers: response.headers,
        events: parseCmdcodeStream(response.body, { signal, model: model.id }),
      };
    },
  };

  return {
    upstreamId: record.id,
    kind: 'cmdcode',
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

export const cmdcodeProviderModule: ProviderModule = {
  create: createCmdcodeProvider,
  defaultFlags: CMDCODE_DEFAULT_FLAGS,
};

export type { CmdcodeOAuthCallback };
export { parseCmdcodeCallbackUrl, fetchCmdcodeAccountIdentity };
