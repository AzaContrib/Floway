import { fetchCmdcodeAccountIdentity } from './auth/oauth.ts';
import { assertCmdcodeUpstreamRecord, type CmdcodeUpstreamConfig } from './config.ts';
import { fetchCmdcodeQuotaSnapshot } from './quota.ts';
import type { Fetcher } from '@floway-dev/http';
import { runScheduledUsageRefresh, type UpstreamRecord, type UpstreamRuntimeRepo, type UpstreamScheduledOptions } from '@floway-dev/upstream';
import { readCmdcodeUpstreamState, type CmdcodeQuotaEntry } from '@floway-dev/upstream-cmdcode-shared';

const persistQuota = async (repo: UpstreamRuntimeRepo, upstreamId: string, entry: CmdcodeQuotaEntry): Promise<void> => {
  await repo.upstreams.saveState(upstreamId, current => {
    const state = readCmdcodeUpstreamState(current);
    return { ...state, quota: entry };
  });
};

export const refreshCmdcodeAccount = async (
  upstreamId: string,
  config: CmdcodeUpstreamConfig,
  fetcher: Fetcher,
  repo: UpstreamRuntimeRepo,
): Promise<CmdcodeQuotaEntry> => {
  const entry = await fetchCmdcodeQuotaSnapshot({ apiKey: config.apiKey, baseUrl: config.baseUrl, cliVersion: config.cliVersion, fetcher });
  await persistQuota(repo, upstreamId, entry);
  const identity = await fetchCmdcodeAccountIdentity({ apiKey: config.apiKey, baseUrl: config.baseUrl, cliVersion: config.cliVersion, fetcher });
  await repo.upstreams.saveState(upstreamId, current => {
    const state = readCmdcodeUpstreamState(current);
    return { ...state, account: { fetchedAt: Date.now(), name: identity.name, email: identity.email, plan: identity.plan } };
  });
  return entry;
};

export const runCmdcodeScheduledTask = async (record: UpstreamRecord, options: UpstreamScheduledOptions): Promise<void> => {
  const config = assertCmdcodeUpstreamRecord(record).config;
  const state = readCmdcodeUpstreamState(record.state);
  await runScheduledUsageRefresh(record, options, state.quota?.fetchedAt ?? null, async (fetcher, repo) => {
    await refreshCmdcodeAccount(record.id, config, fetcher, repo);
  });
};
