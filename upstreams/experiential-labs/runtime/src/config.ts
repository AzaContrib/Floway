import { createSnapshotConfigReader, isRecord, type UpstreamRecord } from '@floway-dev/upstream';

export interface ExperientialLabsUpstreamConfig {
  apiKey: string;
}

export type ExperientialLabsUpstreamRecord = UpstreamRecord & {
  kind: 'experiential-labs';
  config: ExperientialLabsUpstreamConfig;
};

export const parseExperientialLabsUpstreamConfig = (value: unknown): ExperientialLabsUpstreamConfig => {
  if (!isRecord(value)) throw new TypeError('Malformed experiential-labs upstream config: config must be an object');
  if (typeof value.apiKey !== 'string' || value.apiKey.trim() === '') {
    throw new TypeError('Malformed experiential-labs upstream config: apiKey must be a non-empty string');
  }
  return { apiKey: value.apiKey.trim() };
};

export const assertExperientialLabsUpstreamRecord = (record: UpstreamRecord): ExperientialLabsUpstreamRecord => {
  if (record.kind !== 'experiential-labs') {
    throw new TypeError(`Expected experiential-labs upstream record, got ${record.kind}`);
  }
  return { ...record, kind: 'experiential-labs', config: parseExperientialLabsUpstreamConfig(record.config) };
};

export const parseExperientialLabsConfigFromSnapshot = createSnapshotConfigReader(
  'experiential-labs',
  parseExperientialLabsUpstreamConfig,
);

// Credits and key limits belong to the credential; changing anything else
// keeps the observed account reading.
export const experientialLabsStateSurvivesConfigChange = (previous: unknown, next: ExperientialLabsUpstreamConfig): boolean =>
  parseExperientialLabsUpstreamConfig(previous).apiKey === next.apiKey;
