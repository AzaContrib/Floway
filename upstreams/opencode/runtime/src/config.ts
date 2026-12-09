// OpenCode upstream configuration. One upstream is one OpenCode Go API key:
// the key identifies the subscription, and the base URL is the origin it
// belongs to. The default is the official Go plan gate; an operator can point
// it at a compatible proxy.

import { OPENCODE_DEFAULT_BASE_URL } from './constants.ts';
import { createSnapshotConfigReader, isRecord, type UpstreamRecord } from '@floway-dev/upstream';

export interface OpencodeUpstreamConfig {
  baseUrl: string;
  apiKey: string;
}

export type OpencodeUpstreamRecord = UpstreamRecord & {
  kind: 'opencode';
  config: OpencodeUpstreamConfig;
};

const nonEmptyStringField = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`Malformed opencode upstream config: ${field} must be a non-empty string`);
  return value.trim();
};

// A blank base URL means the official Go origin; the field is only an override
// for a proxy or a regional gate.
const baseUrlField = (value: unknown): string => {
  const raw = value ?? '';
  const baseUrl = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : OPENCODE_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('invalid protocol');
  } catch {
    throw new Error('Malformed opencode upstream config: baseUrl must be an http(s) URL');
  }
  return baseUrl;
};

export const parseOpencodeUpstreamConfig = (config: unknown): OpencodeUpstreamConfig => {
  if (!isRecord(config)) throw new Error('Malformed opencode upstream config: config must be an object');
  return {
    baseUrl: baseUrlField(config.baseUrl),
    apiKey: nonEmptyStringField(config.apiKey, 'apiKey'),
  };
};

export const assertOpencodeUpstreamRecord = (record: UpstreamRecord): OpencodeUpstreamRecord => {
  if (record.kind !== 'opencode') throw new Error(`Expected opencode upstream record, got ${record.kind}`);
  return { ...record, kind: 'opencode', config: parseOpencodeUpstreamConfig(record.config) };
};

export const parseOpencodeConfigFromSnapshot = createSnapshotConfigReader('opencode', parseOpencodeUpstreamConfig);

// The Go plan quota snapshot belongs to the API key; a base-URL change under
// the same key keeps the observed windows.
export const opencodeStateSurvivesConfigChange = (previous: unknown, next: OpencodeUpstreamConfig): boolean =>
  parseOpencodeUpstreamConfig(previous).apiKey === next.apiKey;
