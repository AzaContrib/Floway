import { describe, expect, test } from 'vitest';

import { readExperientialLabsUpstreamState } from '../src/state.ts';
import { experientialLabsMetrics, resolveUpstreamMetricDisplays } from '../src/upstream-metrics.ts';
import { readExperientialLabsAccountUsage } from '../src/usage.ts';

const creditsResponse = {
  data: {
    total_credits: 31,
    total_usage: 1.25,
    plan: {
      tier: 'pro',
      allowance: {
        today: { used_credits: 150, limit_credits: 700, remaining_credits: 550, resets_at: '2026-12-20T00:00:00Z' },
        billing_cycle: { used_credits: 1200, limit_credits: 2000, remaining_credits: 800, resets_at: '2027-01-19T00:00:00Z' },
      },
      included_models: [],
      org_wide: [],
      free_core: null,
      retiring_benefits: [],
    },
  },
};

const keyResponse = {
  data: {
    label: 'test',
    usage: 0.5,
    limit: 10,
    limit_remaining: 7.5,
    limit_reset: 'monthly',
    is_free_tier: false,
    usage_daily: 0.1,
    usage_weekly: 0.3,
    usage_monthly: 0.5,
  },
};

const usageData = { credits: creditsResponse, key: keyResponse };

describe('Experiential Labs usage', () => {
  test('reads credit balance, plan allowances and key limits', () => {
    expect(readExperientialLabsAccountUsage(usageData)).toEqual({
      credits: {
        totalCreditsUsd: 31,
        totalUsageUsd: 1.25,
        balanceUsd: 29.75,
        planTier: 'pro',
        dailyAllowance: { usedCredits: 150, limitCredits: 700, remainingCredits: 550, resetsAt: '2026-12-20T00:00:00Z' },
        billingCycleAllowance: { usedCredits: 1200, limitCredits: 2000, remainingCredits: 800, resetsAt: '2027-01-19T00:00:00Z' },
      },
      key: {
        label: 'test',
        usageUsd: 0.5,
        limitUsd: 10,
        limitRemainingUsd: 7.5,
        limitReset: 'monthly',
        isFreeTier: false,
        usageDailyUsd: 0.1,
        usageWeeklyUsd: 0.3,
        usageMonthlyUsd: 0.5,
      },
    });
  });

  test('keeps a missing plan and absent optional key fields as null', () => {
    const parsed = readExperientialLabsAccountUsage({
      credits: { data: { total_credits: 5, total_usage: 0, plan: null } },
      key: { data: { label: null, usage: 0, limit: null, limit_remaining: null, limit_reset: null, is_free_tier: true } },
    });
    expect(parsed.credits).toMatchObject({ totalCreditsUsd: 5, totalUsageUsd: 0, balanceUsd: 5, planTier: null, dailyAllowance: null, billingCycleAllowance: null });
    expect(parsed.key).toMatchObject({ label: null, usageUsd: 0, limitUsd: null, limitRemainingUsd: null, limitReset: null, isFreeTier: true, usageDailyUsd: null, usageWeeklyUsd: null, usageMonthlyUsd: null });
  });

  test('rejects malformed usage fields instead of publishing invented readings', () => {
    expect(() => readExperientialLabsAccountUsage({
      credits: { data: { total_credits: -1, total_usage: 0 } },
      key: keyResponse,
    })).toThrow();
    expect(() => readExperientialLabsAccountUsage({
      credits: { data: { total_credits: 5, total_usage: 0, plan: { tier: 'pro', allowance: { today: { used_credits: 1, limit_credits: 2, remaining_credits: 1, resets_at: 'nope' } } } } },
      key: keyResponse,
    })).toThrow(TypeError);
    expect(() => readExperientialLabsAccountUsage({ credits: {}, key: keyResponse })).toThrow();
  });

  test('records the daily plan allowance percentage and displays it in the selected direction', () => {
    const metrics = experientialLabsMetrics(usageData);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]!.name).toBe('quota.used_percent');
    expect(metrics[0]!.labels).toEqual({ window: 'day' });
    expect(metrics[0]!.value).toBeCloseTo((150 / 700) * 100);

    const remaining = resolveUpstreamMetricDisplays([
      { ...metrics[0]!, timestamp: 1 },
    ], { quotaDisplay: 'remaining' })[0]!.display;
    expect(remaining.unit).toBe('percent');
    expect(remaining.windowSeconds).toBe(86_400);
    expect(remaining.labelKey).toBe('monitoring.upstreams.series.remaining');
    expect(remaining.toDisplayValue(25)).toBe(75);
  });

  test('reads persisted probe state and rejects invalid stored observations', () => {
    expect(readExperientialLabsUpstreamState(null)).toEqual({ usageProbe: null });
    const state = readExperientialLabsUpstreamState({
      usageProbe: {
        attemptedAt: 1000,
        observation: { fetchedAt: 1000, data: usageData },
        error: null,
      },
    });
    expect(state.usageProbe?.observation?.fetchedAt).toBe(1000);
    expect(() => readExperientialLabsUpstreamState({
      usageProbe: { attemptedAt: 1, observation: { fetchedAt: 1, data: { credits: {}, key: {} } }, error: null },
    })).toThrow();
    expect(() => readExperientialLabsUpstreamState({ unexpected: null })).toThrow();
  });
});
