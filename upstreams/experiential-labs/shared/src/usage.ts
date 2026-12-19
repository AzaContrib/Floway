import { boolean, nonNegativeNumber, object, string, timestamp } from './validation.ts';

export interface ExperientialLabsCreditWindow {
  usedCredits: number;
  limitCredits: number;
  remainingCredits: number;
  resetsAt: string;
}

export interface ExperientialLabsCredits {
  totalCreditsUsd: number;
  totalUsageUsd: number;
  balanceUsd: number;
  planTier: string | null;
  dailyAllowance: ExperientialLabsCreditWindow | null;
  billingCycleAllowance: ExperientialLabsCreditWindow | null;
}

export interface ExperientialLabsKeyUsage {
  label: string | null;
  usageUsd: number;
  limitUsd: number | null;
  limitRemainingUsd: number | null;
  limitReset: string | null;
  isFreeTier: boolean;
  usageDailyUsd: number | null;
  usageWeeklyUsd: number | null;
  usageMonthlyUsd: number | null;
}

export interface ExperientialLabsUsageSnapshot {
  credits: ExperientialLabsCredits;
  key: ExperientialLabsKeyUsage;
}

export interface ExperientialLabsObservationData {
  credits: unknown;
  key: unknown;
}

const optionalString = (value: unknown, path: string): string | null =>
  value === undefined || value === null ? null : string(value, path);

const optionalNonNegativeNumber = (value: unknown, path: string): number | null =>
  value === undefined || value === null ? null : nonNegativeNumber(value, path);

// GET /api/v1/credits: total_credits and total_usage are USD; plan allowance
// windows are named in credits (1 credit = $0.01).
// https://docs.experientiallabs.ai/reference/openrouter-get-credits
const readCreditWindow = (value: unknown, path: string): ExperientialLabsCreditWindow | null => {
  if (value === undefined || value === null) return null;
  const window = object(value, path);
  return {
    usedCredits: nonNegativeNumber(window.used_credits, `${path}.used_credits`),
    limitCredits: nonNegativeNumber(window.limit_credits, `${path}.limit_credits`),
    remainingCredits: nonNegativeNumber(window.remaining_credits, `${path}.remaining_credits`),
    resetsAt: timestamp(window.resets_at, `${path}.resets_at`),
  };
};

const readCredits = (value: unknown): ExperientialLabsCredits => {
  const body = object(value, 'Experiential Labs credits response');
  const data = object(body.data, 'Experiential Labs credits response.data');
  const totalCreditsUsd = nonNegativeNumber(data.total_credits, 'Experiential Labs credits.total_credits');
  const totalUsageUsd = nonNegativeNumber(data.total_usage, 'Experiential Labs credits.total_usage');
  const plan = data.plan === undefined || data.plan === null ? null : object(data.plan, 'Experiential Labs credits.plan');
  let planTier: string | null = null;
  let dailyAllowance: ExperientialLabsCreditWindow | null = null;
  let billingCycleAllowance: ExperientialLabsCreditWindow | null = null;
  if (plan !== null) {
    planTier = string(plan.tier, 'Experiential Labs credits.plan.tier');
    if (plan.allowance !== undefined && plan.allowance !== null) {
      const allowance = object(plan.allowance, 'Experiential Labs credits.plan.allowance');
      dailyAllowance = readCreditWindow(allowance.today, 'Experiential Labs credits.plan.allowance.today');
      billingCycleAllowance = readCreditWindow(allowance.billing_cycle, 'Experiential Labs credits.plan.allowance.billing_cycle');
    }
  }
  return {
    totalCreditsUsd,
    totalUsageUsd,
    // The balance is a derived wallet figure, not a separately reported field.
    balanceUsd: totalCreditsUsd - totalUsageUsd,
    planTier,
    dailyAllowance,
    billingCycleAllowance,
  };
};

// GET /api/v1/key: the presented key's spend and optional cap.
// https://docs.experientiallabs.ai/reference/openrouter-get-current-key
const readKey = (value: unknown): ExperientialLabsKeyUsage => {
  const body = object(value, 'Experiential Labs key response');
  const data = object(body.data, 'Experiential Labs key response.data');
  return {
    label: optionalString(data.label, 'Experiential Labs key.label'),
    usageUsd: nonNegativeNumber(data.usage, 'Experiential Labs key.usage'),
    limitUsd: optionalNonNegativeNumber(data.limit, 'Experiential Labs key.limit'),
    limitRemainingUsd: optionalNonNegativeNumber(data.limit_remaining, 'Experiential Labs key.limit_remaining'),
    limitReset: optionalString(data.limit_reset, 'Experiential Labs key.limit_reset'),
    isFreeTier: boolean(data.is_free_tier, 'Experiential Labs key.is_free_tier'),
    usageDailyUsd: optionalNonNegativeNumber(data.usage_daily, 'Experiential Labs key.usage_daily'),
    usageWeeklyUsd: optionalNonNegativeNumber(data.usage_weekly, 'Experiential Labs key.usage_weekly'),
    usageMonthlyUsd: optionalNonNegativeNumber(data.usage_monthly, 'Experiential Labs key.usage_monthly'),
  };
};

export const readExperientialLabsAccountUsage = (value: unknown): ExperientialLabsUsageSnapshot => {
  const body = object(value, 'Experiential Labs account usage');
  return {
    credits: readCredits(body.credits),
    key: readKey(body.key),
  };
};
