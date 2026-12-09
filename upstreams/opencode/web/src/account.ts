import type { OpencodeDashboardUpstreamRecord } from '@floway-dev/upstream-opencode-control-plane';

export type OpencodeRecord = OpencodeDashboardUpstreamRecord;

export type OpencodeWindowKey = 'rolling' | 'weekly' | 'monthly';

export interface OpencodeWindowReading {
  readonly key: OpencodeWindowKey;
  readonly percent: number;
  readonly resetsAt: string;
  readonly rateLimited: boolean;
}

export interface OpencodeQuotaReading {
  readonly windows: OpencodeWindowReading[];
  readonly fetchedAt: number | null;
}

const WINDOW_KEYS: readonly OpencodeWindowKey[] = ['rolling', 'weekly', 'monthly'];

// OpenCode Go reports subscription-wide quota as three windows on /v1/usage.
// The readout states each one; the status is the upstream's own gate, so a
// rate-limited window is a block rather than an inference from its percentage.
export const readOpencodeQuota = (record: OpencodeRecord): OpencodeQuotaReading => {
  const entry = record.state?.quota ?? null;
  if (entry === null) return { windows: [], fetchedAt: null };
  return {
    windows: WINDOW_KEYS.map(key => {
      const window = entry.data[key];
      return {
        key,
        percent: window.usedPercent,
        resetsAt: window.resetsAt,
        rateLimited: window.status === 'rate-limited',
      };
    }),
    fetchedAt: entry.fetchedAt,
  };
};
