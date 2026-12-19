import type { ExperientialLabsRecord } from '../src/account';
import { createUpstreamWebTestRecord } from '@floway-dev/upstream-web/testing';

export const credits = {
  data: {
    total_credits: 31,
    total_usage: 1.25,
    plan: {
      tier: 'pro',
      allowance: {
        today: { used_credits: 150, limit_credits: 700, remaining_credits: 550, resets_at: '2026-12-20T00:00:00Z' },
        billing_cycle: { used_credits: 1200, limit_credits: 2000, remaining_credits: 800, resets_at: '2027-01-19T00:00:00Z' },
      },
    },
  },
};

export const key = {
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

export const experientialLabsRecord = (usage: { credits: unknown; key: unknown } | null = { credits, key }): ExperientialLabsRecord =>
  createUpstreamWebTestRecord<ExperientialLabsRecord>('up_exp', {
    kind: 'experiential-labs',
    config: { apiKey: 'xpl_fake_test_key' },
    state: {
      usageProbe: usage === null ? null : {
        attemptedAt: 1000,
        error: null,
        observation: { fetchedAt: 1000, data: usage },
      },
    },
  });
