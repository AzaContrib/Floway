import { readExperientialLabsAccountUsage } from './usage.ts';
import {
  quotaPercentDisplay,
  resolveUpstreamMetricDisplaySeries,
  upstreamMetricAxisPriority,
  type UpstreamMetricDisplay,
  type UpstreamMetricDisplayOptions,
  type UpstreamMetricDisplaySeries,
  type UpstreamMetricIdentity,
  type UpstreamMetrics,
  type UpstreamMetricSample,
} from '@floway-dev/upstream-shared';

// The plan's daily allowance is a percentage of the included credits; the
// balance and per-key cap stay in the usage card where an amount and trailing
// window can be shown with their reset rules.
export const experientialLabsMetrics = (data: unknown): UpstreamMetrics => {
  const { credits } = readExperientialLabsAccountUsage(data);
  const allowance = credits.dailyAllowance;
  if (allowance === null || allowance.limitCredits <= 0) return [];
  const usedPercent = Math.min(100, Math.max(0, (allowance.usedCredits / allowance.limitCredits) * 100));
  return [{ name: 'quota.used_percent', labels: { window: 'day' }, value: usedPercent }];
};

const resolveUpstreamMetricDisplay = (
  { name, labels }: UpstreamMetricIdentity,
  options: UpstreamMetricDisplayOptions,
): UpstreamMetricDisplay | null => {
  if (name !== 'quota.used_percent' || labels.window !== 'day') return null;
  return quotaPercentDisplay(options, 'used', {
    name: labels.window,
    labelKey: options.quotaDisplay === 'used'
      ? 'monitoring.upstreams.series.usage'
      : 'monitoring.upstreams.series.remaining',
    axisPriority: upstreamMetricAxisPriority.subscriptionQuota,
    windowSeconds: 86_400,
    emptyValue: null,
    form: 'area',
  });
};

export const resolveUpstreamMetricDisplays = (
  samples: readonly UpstreamMetricSample[],
  options: UpstreamMetricDisplayOptions,
): UpstreamMetricDisplaySeries[] =>
  resolveUpstreamMetricDisplaySeries(samples, options, resolveUpstreamMetricDisplay);
