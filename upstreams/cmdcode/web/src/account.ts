import type { CmdcodeDashboardUpstreamRecord } from '@floway-dev/upstream-cmdcode-control-plane';

export type CmdcodeRecord = CmdcodeDashboardUpstreamRecord;

export const cmdcodePlanLabel = (record: CmdcodeRecord): string | null => record.state?.account?.plan ?? null;

export interface CmdcodeWindowReading {
  readonly key: string;
  readonly minutes: number;
  readonly percent: number;
  readonly resetAt: string | null;
  readonly exceeded: boolean;
}

export interface CmdcodeQuotaReading {
  readonly windows: CmdcodeWindowReading[];
  readonly credits: number;
  readonly fetchedAt: number | null;
}

const WINDOWS = [
  { key: 'fiveHour', minutes: 300 },
  { key: 'daily', minutes: 1440 },
  { key: 'weekly', minutes: 10080 },
] as const;

// Command Code reports its allowance as three rolling windows plus a credit
// balance. The readout states each window the account's plan meters; a plan
// with no window contributes none.
export const readCmdcodeQuota = (record: CmdcodeRecord): CmdcodeQuotaReading => {
  const entry = record.state?.quota ?? null;
  if (entry === null) return { windows: [], credits: 0, fetchedAt: null };
  const snapshot = entry.data;
  const windows: CmdcodeWindowReading[] = [];
  for (const definition of WINDOWS) {
    const window = snapshot[definition.key];
    if (window === null || window.cap <= 0) continue;
    windows.push({
      key: definition.key,
      minutes: definition.minutes,
      percent: 100 * window.used / window.cap,
      resetAt: window.resetAt,
      exceeded: window.exceeded,
    });
  }
  return { windows, credits: snapshot.purchasedCredits ?? 0, fetchedAt: entry.fetchedAt };
};
