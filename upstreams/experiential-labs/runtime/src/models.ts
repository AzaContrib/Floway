import { assertExperientialLabsUpstreamRecord } from './config.ts';
import { EXPERIENTIAL_LABS_MODELS_PATH } from './constants.ts';
import { EXPERIENTIAL_LABS_DEFAULT_OPTIONS } from './defaults.ts';
import { experientialLabsFetch } from './fetch.ts';
import type { Fetcher } from '@floway-dev/http';
import {
  modelPricing,
  tokenPricingEntry,
  type DecimalString,
  type PriceVector,
} from '@floway-dev/pricing';
import {
  fetchUpstreamModels,
  isRecord,
  resolveEffectiveOptions,
  UpstreamModelsUnavailableError,
  type UpstreamGetModelsOptions,
  type UpstreamModel,
  type UpstreamOptionValues,
} from '@floway-dev/upstream';

export interface ExperientialLabsModelData {
  chatMaxTokensField?: string;
}

// The catalog includes embedding, image, audio, video and decision models
// without a chat endpoint. Floway only routes the chat protocols here, so
// non-chat rows are not published as chat models.
// https://docs.experientiallabs.ai/reference/list-models
const NON_CHAT_MODEL_ID = /(?:^|[/_-])(?:embed|embedding|embeddings|image|images|imagine|transcribe|transcription|tts|speech|audio|voice|whisper|video|rerank|decision|decisions)(?:$|[/_-])|^(?:gpt-image|chatgpt-image)|deepgram|eleven/i;

const positiveInteger = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

const nanoUsdPerMillionToDecimal = (nano: number): DecimalString => {
  const whole = Math.floor(nano / 1_000_000_000);
  const fraction = String(nano % 1_000_000_000).padStart(9, '0').replace(/0+$/, '');
  return (fraction === '' ? String(whole) : `${whole}.${fraction}`) as DecimalString;
};

const readRate = (body: Record<string, unknown>, fields: readonly string[]): DecimalString | undefined => {
  for (const field of fields) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return undefined;
    return nanoUsdPerMillionToDecimal(value);
  }
  return undefined;
};

// Published prices are integer nano-USD per million tokens. `tokenPricingEntry`
// converts the USD-per-million vector to the canonical per-token rates.
const readRates = (value: unknown): PriceVector | null => {
  if (!isRecord(value)) return null;
  const rates: PriceVector = {};
  const put = (metric: keyof PriceVector, fields: readonly string[]): void => {
    const rate = readRate(value, fields);
    if (rate !== undefined) rates[metric] = rate;
  };
  put('input_tokens', ['input_nano_usd_per_million_tokens']);
  put('input_cache_read_tokens', ['cached_input_nano_usd_per_million_tokens']);
  put('input_cache_write_tokens', ['cache_creation_input_nano_usd_per_million_tokens', 'cache_write_nano_usd_per_million_tokens']);
  put('input_cache_write_1h_tokens', ['cache_creation_1h_input_nano_usd_per_million_tokens']);
  put('input_image_tokens', ['image_input_nano_usd_per_million_tokens']);
  put('output_tokens', ['output_nano_usd_per_million_tokens']);
  put('output_image_tokens', ['image_output_nano_usd_per_million_tokens']);
  return Object.keys(rates).length > 0 ? rates : null;
};

const sameRateMetrics = (base: PriceVector, other: PriceVector): boolean => {
  const baseMetrics = Object.keys(base).toSorted();
  const otherMetrics = Object.keys(other).toSorted();
  return baseMetrics.length === otherMetrics.length && baseMetrics.every((metric, index) => metric === otherMetrics[index]);
};

const readPricing = (value: unknown): UpstreamModel['pricing'] | undefined => {
  if (!isRecord(value)) return undefined;
  try {
    const base = readRates(value);
    if (base === null) return undefined;
    const entries = [tokenPricingEntry(base)];
    const addTier = (raw: unknown, selector: Parameters<typeof tokenPricingEntry>[1]): void => {
      const rates = readRates(raw);
      if (rates !== null && sameRateMetrics(base, rates)) entries.push(tokenPricingEntry(rates, selector));
    };
    if (isRecord(value.priority)) addTier(value.priority, { serviceTier: 'priority' });
    if (isRecord(value.flex)) addTier(value.flex, { serviceTier: 'flex' });
    if (isRecord(value.long_context)) {
      const threshold = positiveInteger(value.long_context.input_threshold_tokens);
      if (threshold !== undefined) addTier(value.long_context, { inputTokens: { operator: 'gte', value: threshold } });
    }
    return modelPricing(...entries);
  } catch {
    // Pricing is best-effort catalog metadata; malformed prices omit the block
    // without hiding the model from the catalog.
    return undefined;
  }
};

const readReasoning = (raw: Record<string, unknown>): NonNullable<NonNullable<UpstreamModel['chat']>['reasoning']> | undefined => {
  if (raw.supports_reasoning !== true) return undefined;
  const supported = Array.isArray(raw.supported_reasoning_efforts)
    ? [...new Set(raw.supported_reasoning_efforts.filter((effort): effort is string => typeof effort === 'string' && effort !== ''))]
    : [];
  if (supported.length === 0) return { adaptive: true };
  const requested = typeof raw.reasoning_effort === 'string' && supported.includes(raw.reasoning_effort)
    ? raw.reasoning_effort
    : undefined;
  const defaultEffort = requested
    ?? (supported.includes('medium') ? 'medium' : supported.includes('high') ? 'high' : supported[0]!);
  return { effort: { supported, default: defaultEffort } };
};

const hasCatalogMetadata = (raw: Record<string, unknown>): boolean =>
  raw.supports_tools !== undefined
  || raw.supports_reasoning !== undefined
  || raw.context_window_tokens !== undefined
  || raw.input_modalities !== undefined;

const readChatInfo = (raw: Record<string, unknown>): UpstreamModel['chat'] | undefined => {
  if (!hasCatalogMetadata(raw)) return undefined;
  const declared = Array.isArray(raw.input_modalities)
    ? raw.input_modalities.filter((modality): modality is string => typeof modality === 'string')
    : [];
  const inputs = new Set<'text' | 'image' | 'audio'>();
  if (declared.length === 0 || declared.includes('text') || declared.includes('pdf')) inputs.add('text');
  if (raw.supports_image_input === true || declared.includes('image')) inputs.add('image');
  if (raw.supports_audio_input === true || declared.includes('audio')) inputs.add('audio');
  if (inputs.size === 0) inputs.add('text');
  const chat: NonNullable<UpstreamModel['chat']> = {
    modalities: { input: [...inputs], output: ['text'] },
  };
  const reasoning = readReasoning(raw);
  if (reasoning !== undefined) chat.reasoning = reasoning;
  return chat;
};

const projectModel = (value: unknown, options: UpstreamOptionValues): UpstreamModel | null => {
  if (!isRecord(value)) return null;
  const id = value.id;
  if (typeof id !== 'string' || id === '') return null;
  if (value.supports_completions === false || value.supports_embeddings === true || value.supports_image_generation === true) return null;
  if (NON_CHAT_MODEL_ID.test(id)) return null;

  const limits: UpstreamModel['limits'] = {};
  const context = positiveInteger(value.context_window_tokens);
  if (context !== undefined) limits.max_context_window_tokens = context;
  const output = positiveInteger(value.maximum_output_tokens);
  if (output !== undefined) limits.max_output_tokens = output;

  const chatMaxTokensField = typeof value.chat_max_tokens_field === 'string' && value.chat_max_tokens_field !== ''
    ? value.chat_max_tokens_field
    : undefined;
  const upstreamData: ExperientialLabsModelData = chatMaxTokensField === undefined ? {} : { chatMaxTokensField };

  const model: UpstreamModel = {
    id,
    upstreamModelId: id,
    owned_by: typeof value.owned_by === 'string' && value.owned_by !== '' ? value.owned_by : 'experiential-labs',
    limits,
    kind: 'chat',
    // Experiential Labs serves every catalog chat model over Chat Completions,
    // Responses, Anthropic Messages and Gemini generateContent.
    // https://docs.experientiallabs.ai/docs/models
    endpoints: {
      openaiChatCompletions: {},
      openaiResponses: {},
      anthropicMessages: {},
      geminiGenerateContent: {},
    },
    upstreamData,
    options,
    opaqueBlobCompatibilityScope: { bindToUpstream: true },
  };
  if (typeof value.display_name === 'string' && value.display_name !== '') model.display_name = value.display_name;
  if (typeof value.name === 'string' && value.name !== '') model.display_name ??= value.name;
  if (typeof value.created === 'number' && Number.isFinite(value.created)) model.created = value.created;
  const chat = readChatInfo(value);
  if (chat !== undefined) model.chat = chat;
  const pricing = readPricing(value.pricing);
  if (pricing !== undefined) model.pricing = pricing;
  return model;
};

const projectCatalog = (value: unknown, options: UpstreamOptionValues): UpstreamModel[] => {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    throw new TypeError('Experiential Labs /v1/models response must contain a data array');
  }
  const models: UpstreamModel[] = [];
  for (const raw of value.data) {
    const model = projectModel(raw, options);
    if (model !== null) models.push(model);
  }
  return models;
};

export const fetchExperientialLabsModels = (
  config: Parameters<typeof experientialLabsFetch>[0],
  fetcher: Fetcher,
  options: UpstreamOptionValues,
): Promise<UpstreamModel[]> =>
  fetchUpstreamModels(
    () => experientialLabsFetch(config, EXPERIENTIAL_LABS_MODELS_PATH, { method: 'GET' }, fetcher),
    value => {
      try {
        return projectCatalog(value, options);
      } catch (cause) {
        throw new UpstreamModelsUnavailableError(null, cause);
      }
    },
  );

export const getExperientialLabsModels = (record: Parameters<typeof assertExperientialLabsUpstreamRecord>[0], { fetcher }: UpstreamGetModelsOptions): Promise<UpstreamModel[]> => {
  const { config } = assertExperientialLabsUpstreamRecord(record);
  const options = resolveEffectiveOptions(EXPERIENTIAL_LABS_DEFAULT_OPTIONS, [record.optionOverrides]);
  return fetchExperientialLabsModels(config, fetcher, options);
};
