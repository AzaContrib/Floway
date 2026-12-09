// Command Code model catalog.
//
// The upstream publishes its catalog at `/provider/v1/models` (optionally
// `?view=client`, which adds the client-facing fields). Each entry already
// names its provider prefix (`deepseek/deepseek-v4-flash`), and that exact id
// is what `/v1/generate` expects back, so the public id and the upstream id are
// the same string.
//
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/models.go#L183-L250

import { assertCmdcodeUpstreamRecord } from './config.ts';
import { CMDCODE_MODELS_PATH } from './constants.ts';
import { CMDCODE_DEFAULT_OPTIONS } from './defaults.ts';
import { cmdcodeHeaders } from './fetch.ts';
import type { Fetcher } from '@floway-dev/http';
import { resolveEffectiveOptions, UpstreamModelsUnavailableError, type UpstreamGetModelsOptions, type UpstreamModel, type UpstreamOptionValues, type UpstreamRecord } from '@floway-dev/upstream';
import type { ModelEndpoints } from '@floway-dev/upstream-shared';

// What one catalog row carries. The upstream sends camelCase; the legacy shape
// nested the list under `data` and the client view under `models`.
export interface CmdcodeRawModel {
  id: string;
  name: string | null;
  contextLength: number | null;
  maxOutputTokens: number | null;
  inputModalities: readonly string[];
  reasoningEfforts: readonly string[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;

const positiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;

const string = (value: unknown): string | null => typeof value === 'string' && value !== '' ? value : null;

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];

const parseRawModel = (value: unknown, index: number): CmdcodeRawModel => {
  const obj = record(value);
  const id = string(obj?.id);
  if (obj === null || id === null) throw new TypeError(`Command Code /provider/v1/models entry ${index} is missing an id`);
  return {
    id,
    name: string(obj.name),
    // The catalog has spelled this both ways across revisions.
    contextLength: positiveInt(obj.contextLength) ?? positiveInt(obj.contextWindow),
    maxOutputTokens: positiveInt(obj.maxOutputTokens),
    inputModalities: stringList(obj.inputModalities),
    reasoningEfforts: stringList(obj.reasoningEfforts),
  };
};

// The catalog response: `{models}` from `?view=client`, `{data}` from the
// legacy path. Both may carry an ETag for conditional refresh, which the
// caller threads through its cache.
export const fetchCmdcodeCatalog = async (input: { apiKey: string; baseUrl: string; cliVersion?: string | undefined; fetcher: Fetcher }): Promise<CmdcodeRawModel[]> => {
  const url = new URL(CMDCODE_MODELS_PATH, input.baseUrl);
  url.searchParams.set('view', 'client');
  let response = await input.fetcher(url.toString(), { method: 'GET', headers: cmdcodeHeaders(input.apiKey, { cliVersion: input.cliVersion }) });
  if (response.status === 400 || response.status === 404) {
    // Older origins serve only the unprefixed view.
    await response.body?.cancel();
    response = await input.fetcher(new URL(CMDCODE_MODELS_PATH, input.baseUrl).toString(), { method: 'GET', headers: cmdcodeHeaders(input.apiKey, { cliVersion: input.cliVersion }) });
  }
  if (!response.ok) {
    throw new UpstreamModelsUnavailableError({ status: response.status, headers: new Headers(response.headers), body: await response.text() });
  }
  const parsed = record(await response.json());
  const items = parsed?.models ?? parsed?.data;
  if (!Array.isArray(items)) throw new Error('Command Code /provider/v1/models response missing a models array');
  return items.map(parseRawModel);
};

// The provider translates Anthropic Messages onto Command Code's
// `/v1/generate` body, so every chat model advertises the Anthropic Messages
// endpoint; Floway translates whichever source protocol the client used onto
// it. The upstream also reads images inline, so a model listing them accepts
// image input.
const CHAT_ENDPOINTS: ModelEndpoints = { anthropicMessages: {} };

export const cmdcodeRawToUpstreamModel = (raw: CmdcodeRawModel, options: UpstreamOptionValues): UpstreamModel => {
  const limits: UpstreamModel['limits'] = {};
  if (raw.contextLength !== null) limits.max_context_window_tokens = raw.contextLength;
  if (raw.maxOutputTokens !== null) limits.max_output_tokens = raw.maxOutputTokens;
  const model: UpstreamModel = {
    id: raw.id,
    upstreamModelId: raw.id,
    ...(raw.name !== null ? { display_name: raw.name } : {}),
    owned_by: 'commandcode',
    limits,
    kind: 'chat',
    endpoints: CHAT_ENDPOINTS,
    options,
    opaqueBlobCompatibilityScope: { bindToUpstream: true },
  };
  if (raw.reasoningEfforts.length > 0) {
    model.chat = { reasoning: { effort: { supported: [...raw.reasoningEfforts], default: raw.reasoningEfforts[0]! } } };
  }
  const modalities = raw.inputModalities.filter((item): item is 'text' | 'image' => item === 'text' || item === 'image');
  if (modalities.includes('image')) {
    model.chat = { ...model.chat, modalities: { input: ['text', 'image'], output: ['text'] } };
  }
  return model;
};

export const getCmdcodeModels = async (record: UpstreamRecord, { fetcher }: UpstreamGetModelsOptions): Promise<UpstreamModel[]> => {
  const { config } = assertCmdcodeUpstreamRecord(record);
  const options = resolveEffectiveOptions(CMDCODE_DEFAULT_OPTIONS, [record.optionOverrides]);
  const raw = await fetchCmdcodeCatalog({ apiKey: config.apiKey, baseUrl: config.baseUrl, cliVersion: config.cliVersion, fetcher });
  return raw.map(item => cmdcodeRawToUpstreamModel(item, options));
};
