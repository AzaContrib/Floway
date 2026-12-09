// OpenCode Go model catalog.
//
// /v1/models on the Go origin lists every model the plan can serve with its
// capabilities, limits and prices. The gateway's chat-completions shim serves
// all chat models regardless of the model's native protocol (Anthropic
// Messages, OpenAI Responses, ...), so every chat row advertises the OpenAI
// Chat Completions endpoint.
//
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/models/discovery.go

import { assertOpencodeUpstreamRecord, type OpencodeUpstreamConfig } from './config.ts';
import { OPENCODE_DEFAULT_OPTIONS } from './defaults.ts';
import { opencodeFetchModels } from './fetch.ts';
import type { Fetcher } from '@floway-dev/http';
import { tokenBasePricing, type ModelPricing, type PriceVector } from '@floway-dev/pricing';
import { isRecord, resolveEffectiveOptions, UpstreamModelsUnavailableError, type UpstreamGetModelsOptions, type UpstreamModel, type UpstreamOptionValues, type UpstreamRecord } from '@floway-dev/upstream';

export interface OpencodeRawModel {
  id: string;
  name?: string;
  created?: number;
  owned_by?: string;
  type?: string;
  recommendedApi?: string;
  apiKeys: string[];
  limits?: { max_context_window_tokens?: number; max_prompt_tokens?: number; max_output_tokens?: number };
  pricing?: ModelPricing;
  chat?: UpstreamModel['chat'];
}

const string = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];

const positiveNumber = (value: unknown): number | undefined => {
  const parsed = number(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
};

// The native APIs that the chat-completions shim can serve. System One,
// interactions, generate-content and embeddings are filtered out: their rows
// are not chat models.
const CHAT_NATIVE_APIS = new Set(['chat-completions', 'messages', 'responses']);

const pricing = (value: unknown): ModelPricing | undefined => {
  if (!isRecord(value) || !isRecord(value.text)) return undefined;
  const text = value.text;
  const input = isRecord(text.input) ? text.input : null;
  const output = isRecord(text.output) ? text.output : null;
  const cache = input && isRecord(input.cache) ? input.cache : null;
  const rates: PriceVector = {};
  const inputPrice = input ? number(input.price) : undefined;
  if (inputPrice !== undefined) rates.input_tokens = String(inputPrice);
  const cacheRead = cache ? number(cache.read) : undefined;
  if (cacheRead !== undefined) rates.input_cache_read_tokens = String(cacheRead);
  const cacheWrite = cache ? number(cache.write) : undefined;
  if (cacheWrite !== undefined) rates.input_cache_write_tokens = String(cacheWrite);
  const outputPrice = output ? number(output.price) : undefined;
  if (outputPrice !== undefined) rates.output_tokens = String(outputPrice);
  return Object.keys(rates).length === 0 ? undefined : tokenBasePricing(rates);
};

const limits = (value: unknown): OpencodeRawModel['limits'] => {
  if (!isRecord(value)) return undefined;
  const parsed: NonNullable<OpencodeRawModel['limits']> = {};
  const context = positiveNumber(value.context);
  if (context !== undefined) parsed.max_context_window_tokens = context;
  const input = positiveNumber(value.input);
  if (input !== undefined) parsed.max_prompt_tokens = input;
  const output = positiveNumber(value.output);
  if (output !== undefined) parsed.max_output_tokens = output;
  return Object.keys(parsed).length === 0 ? undefined : parsed;
};

const chat = (value: unknown): UpstreamModel['chat'] => {
  if (!isRecord(value)) return undefined;
  const info: NonNullable<UpstreamModel['chat']> = {};
  const modalities = isRecord(value.modalities) ? value.modalities : null;
  if (modalities) {
    const input = stringList(modalities.input);
    info.modalities = {
      input: [...new Set([...(input.includes('text') ? ['text'] as const : []), ...(input.some(item => item.startsWith('image/')) ? ['image'] as const : [])])],
      output: ['text'],
    };
  }
  const reasoning = isRecord(value.reasoning) ? value.reasoning : null;
  if (reasoning?.supported === true) {
    const effort = stringList(reasoning.effort);
    if (effort.length > 0) {
      const configured = isRecord(reasoning.default) && reasoning.default.type === 'effort' ? string(reasoning.default.value) : undefined;
      const fallback = effort.includes('medium') ? 'medium' : effort.includes('high') ? 'high' : effort[0]!;
      info.reasoning = { effort: { supported: effort, default: configured !== undefined && effort.includes(configured) ? configured : fallback } };
    } else if (reasoning.toggle === true) {
      info.reasoning = { adaptive: true };
    }
  }
  return Object.keys(info).length === 0 ? undefined : info;
};

const parseRawModel = (value: unknown): OpencodeRawModel | null => {
  if (!isRecord(value)) return null;
  const id = string(value.id);
  if (id === undefined) return null;
  const apiKeys = isRecord(value.api) ? Object.keys(value.api) : [];
  const recommendedApi = string(value.recommended_api);
  const nativeChat = recommendedApi !== undefined && CHAT_NATIVE_APIS.has(recommendedApi)
    ? true
    : apiKeys.some(key => CHAT_NATIVE_APIS.has(key));
  if (value.type !== 'chat' || !nativeChat) return null;
  const raw: OpencodeRawModel = { id, apiKeys };
  const name = string(value.name);
  if (name !== undefined) raw.name = name;
  const created = number(value.created);
  if (created !== undefined) raw.created = created;
  const ownedBy = string(value.owned_by);
  if (ownedBy !== undefined) raw.owned_by = ownedBy;
  const type = string(value.type);
  if (type !== undefined) raw.type = type;
  if (recommendedApi !== undefined) raw.recommendedApi = recommendedApi;
  const parsedLimits = limits(value.limit);
  if (parsedLimits !== undefined) raw.limits = parsedLimits;
  const parsedPricing = pricing(value.cost);
  if (parsedPricing !== undefined) raw.pricing = parsedPricing;
  const parsedChat = chat({ modalities: value.modalities, reasoning: isRecord(value.capabilities) ? value.capabilities.reasoning : undefined });
  if (parsedChat !== undefined) raw.chat = parsedChat;
  return raw;
};

export const fetchOpencodeCatalog = async (config: OpencodeUpstreamConfig, fetcher: Fetcher): Promise<OpencodeRawModel[]> => {
  const response = await opencodeFetchModels(config, fetcher);
  if (!response.ok) {
    throw new UpstreamModelsUnavailableError({ status: response.status, headers: new Headers(response.headers), body: await response.text() });
  }
  const parsed = await response.json();
  if (!isRecord(parsed) || !Array.isArray(parsed.data)) throw new Error('OpenCode /v1/models response is missing its data array');
  return parsed.data.map(parseRawModel).filter((model): model is OpencodeRawModel => model !== null);
};

export const opencodeRawToUpstreamModel = (raw: OpencodeRawModel, options: UpstreamOptionValues): UpstreamModel => ({
  id: raw.id,
  upstreamModelId: raw.id,
  ...(raw.name !== undefined ? { display_name: raw.name } : {}),
  ...(raw.owned_by !== undefined ? { owned_by: raw.owned_by } : {}),
  ...(raw.created !== undefined ? { created: raw.created } : {}),
  limits: raw.limits ?? {},
  ...(raw.pricing !== undefined ? { pricing: raw.pricing } : {}),
  ...(raw.chat !== undefined ? { chat: raw.chat } : {}),
  kind: 'chat',
  endpoints: { openaiChatCompletions: {} },
  options,
  opaqueBlobCompatibilityScope: { bindToUpstream: true },
});

export const getOpencodeModels = async (record: UpstreamRecord, { fetcher }: UpstreamGetModelsOptions): Promise<UpstreamModel[]> => {
  const { config } = assertOpencodeUpstreamRecord(record);
  const options = resolveEffectiveOptions(OPENCODE_DEFAULT_OPTIONS, [record.optionOverrides]);
  const raw = await fetchOpencodeCatalog(config, fetcher);
  return raw.map(model => opencodeRawToUpstreamModel(model, options));
};
