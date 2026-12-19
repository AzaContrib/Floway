import type { ExperientialLabsDashboardUpstreamRecord } from '@floway-dev/upstream-experiential-labs-control-plane';
import {
  readExperientialLabsAccountUsage,
  type ExperientialLabsCreditWindow,
  type ExperientialLabsKeyUsage,
  type ExperientialLabsUsageSnapshot,
} from '@floway-dev/upstream-experiential-labs-shared';
import { formatUsdNumber } from '@floway-dev/web-lib';

export type ExperientialLabsRecord = ExperientialLabsDashboardUpstreamRecord;

export const experientialLabsMoney = (amount: number, locale: string): string =>
  formatUsdNumber(amount, locale, { maximumFractionDigits: 4 });

export const experientialLabsUsage = (record: ExperientialLabsRecord): ExperientialLabsUsageSnapshot | null => {
  const observation = record.state?.usageProbe?.observation ?? null;
  return observation === null ? null : readExperientialLabsAccountUsage(observation.data);
};

export const experientialLabsPlanLabel = (record: ExperientialLabsRecord): string | null => {
  const tier = experientialLabsUsage(record)?.credits.planTier ?? null;
  if (tier === null) return null;
  const styled = tier.charAt(0).toUpperCase() + tier.slice(1);
  return `Experiential Labs ${styled}`;
};

export const experientialLabsCreditWindowPercent = (window: ExperientialLabsCreditWindow): number =>
  window.limitCredits <= 0
    ? 0
    : Math.min(100, Math.max(0, (window.usedCredits / window.limitCredits) * 100));

export const experientialLabsKeyLimitPercent = (key: ExperientialLabsKeyUsage): number => {
  if (key.limitUsd === null || key.limitRemainingUsd === null || key.limitUsd <= 0) return 0;
  const used = Math.max(0, key.limitUsd - key.limitRemainingUsd);
  return Math.min(100, Math.max(0, (used / key.limitUsd) * 100));
};
