import { assertOpencodeUpstreamRecord, type OpencodeUpstreamConfig } from './config.ts';
import { fetchOpencodeQuota } from './quota.ts';
import type { Fetcher } from '@floway-dev/http';
import { runScheduledUsageRefresh, type UpstreamRecord, type UpstreamRuntimeRepo, type UpstreamScheduledOptions } from '@floway-dev/upstream';
import { readOpencodeUpstreamState, type OpencodeQuotaEntry } from '@floway-dev/upstream-opencode-shared';

const persistQuota = async (repo: UpstreamRuntimeRepo, upstreamId: string, entry: OpencodeQuotaEntry): Promise<void> => {
  await repo.upstreams.saveState(upstreamId, current => {
    const state = readOpencodeUpstreamState(current);
    return { ...state, quota: entry };
  });
};

export const refreshOpencodeQuota = async (
  upstreamId: string,
  config: OpencodeUpstreamConfig,
  fetcher: Fetcher,
  repo: UpstreamRuntimeRepo,
): Promise<void> => {
  const entry = await fetchOpencodeQuota(config, fetcher);
  await persistQuota(repo, upstreamId, entry);
};

export const runOpencodeScheduledTask = async (record: UpstreamRecord, options: UpstreamScheduledOptions): Promise<void> => {
  const config = assertOpencodeUpstreamRecord(record).config;
  const state = readOpencodeUpstreamState(record.state);
  await runScheduledUsageRefresh(record, options, state.quota?.fetchedAt ?? null, async (fetcher, repo) => {
    await refreshOpencodeQuota(record.id, config, fetcher, repo);
  });
};
