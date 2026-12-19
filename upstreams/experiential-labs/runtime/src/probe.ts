import { assertExperientialLabsUpstreamRecord, type ExperientialLabsUpstreamConfig } from './config.ts';
import { EXPERIENTIAL_LABS_CREDITS_PATH, EXPERIENTIAL_LABS_KEY_PATH } from './constants.ts';
import { experientialLabsFetch, readExperientialLabsJson } from './fetch.ts';
import type { Fetcher } from '@floway-dev/http';
import {
  recordUpstreamMetrics,
  runScheduledUsageRefresh,
  type UpstreamRecord,
  type UpstreamRuntimeRepo,
  type UpstreamScheduledOptions,
} from '@floway-dev/upstream';
import {
  experientialLabsMetrics,
  readExperientialLabsAccountUsage,
  readExperientialLabsUpstreamState,
  type ExperientialLabsObservation,
  type ExperientialLabsObservationData,
  type ExperientialLabsUpstreamState,
} from '@floway-dev/upstream-experiential-labs-shared';

// Credits and key limits move with traffic, so request-triggered refreshes
// share Ollama's one-minute polling cadence.
export const EXPERIENTIAL_LABS_USAGE_PROBE_MIN_INTERVAL_MS = 60_000;

export const isExperientialLabsUsageProbeDue = (state: ExperientialLabsUpstreamState, now: number): boolean =>
  state.usageProbe === null || now - state.usageProbe.attemptedAt >= EXPERIENTIAL_LABS_USAGE_PROBE_MIN_INTERVAL_MS;

export const fetchExperientialLabsAccountUsage = async (
  config: ExperientialLabsUpstreamConfig,
  fetcher: Fetcher,
): Promise<ExperientialLabsObservationData> => {
  const init = { method: 'GET', headers: new Headers({ accept: 'application/json' }) };
  const [creditsResponse, keyResponse] = await Promise.all([
    experientialLabsFetch(config, EXPERIENTIAL_LABS_CREDITS_PATH, init, fetcher),
    experientialLabsFetch(config, EXPERIENTIAL_LABS_KEY_PATH, init, fetcher),
  ]);
  const [credits, key] = await Promise.all([
    readExperientialLabsJson(creditsResponse, EXPERIENTIAL_LABS_CREDITS_PATH),
    readExperientialLabsJson(keyResponse, EXPERIENTIAL_LABS_KEY_PATH),
  ]);
  const data: ExperientialLabsObservationData = { credits, key };
  readExperientialLabsAccountUsage(data);
  return data;
};

const resolvePersistVersion = async (
  upstreamId: string,
  config: ExperientialLabsUpstreamConfig,
  repo: UpstreamRuntimeRepo,
  expectedVersion?: number,
): Promise<number | null> => {
  if (upstreamId === '') return null;
  if (expectedVersion !== undefined) return expectedVersion;
  const saved = await repo.upstreams.getById(upstreamId);
  if (saved === null) return null;
  const savedConfig = assertExperientialLabsUpstreamRecord(saved).config;
  return savedConfig.apiKey === config.apiKey ? saved.version : null;
};

const persistProbe = async (
  repo: UpstreamRuntimeRepo,
  upstreamId: string,
  version: number,
  attemptedAt: number,
  observation: ExperientialLabsObservation | null,
  error: string | null,
): Promise<boolean> => {
  let accepted = false;
  await repo.upstreams.saveState(upstreamId, (current, currentVersion) => {
    accepted = false;
    if (currentVersion !== version) return current;
    const state = readExperientialLabsUpstreamState(current);
    const previous = state.usageProbe;
    if (previous !== null && previous.attemptedAt > attemptedAt) return current;
    accepted = true;
    return {
      ...state,
      usageProbe: { attemptedAt, observation: observation ?? previous?.observation ?? null, error },
    } satisfies ExperientialLabsUpstreamState;
  });
  return accepted;
};

export const refreshExperientialLabsUsageProbe = async (
  upstreamId: string,
  config: ExperientialLabsUpstreamConfig,
  fetcher: Fetcher,
  repo: UpstreamRuntimeRepo,
  expectedVersion?: number,
): Promise<ExperientialLabsObservation> => {
  const attemptedAt = Date.now();
  const version = await resolvePersistVersion(upstreamId, config, repo, expectedVersion);
  let observation: ExperientialLabsObservation;
  try {
    const data = await fetchExperientialLabsAccountUsage(config, fetcher);
    observation = { fetchedAt: Date.now(), data };
  } catch (error) {
    if (version !== null) {
      try {
        await persistProbe(repo, upstreamId, version, attemptedAt, null, error instanceof Error ? error.message : String(error));
      } catch (persistenceError) {
        throw new AggregateError([error, persistenceError], error instanceof Error ? error.message : String(error));
      }
    }
    throw error;
  }
  if (version !== null) {
    const accepted = await persistProbe(repo, upstreamId, version, attemptedAt, observation, null);
    if (accepted) await recordUpstreamMetrics(repo, upstreamId, experientialLabsMetrics(observation.data), observation.fetchedAt);
  }
  return observation;
};

export const runExperientialLabsScheduledTask = async (
  record: UpstreamRecord,
  options: UpstreamScheduledOptions,
): Promise<void> => {
  const { config } = assertExperientialLabsUpstreamRecord(record);
  const state = readExperientialLabsUpstreamState(record.state);
  await runScheduledUsageRefresh(record, options, state.usageProbe?.observation?.fetchedAt ?? null, async (fetcher, repo) => {
    await refreshExperientialLabsUsageProbe(record.id, config, fetcher, repo);
  });
};
