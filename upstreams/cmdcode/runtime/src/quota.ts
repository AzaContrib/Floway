// Command Code quota snapshot.
//
// Command Code reports usage through four undocumented `/v1/*` endpoints that
// the community CLI reverse-engineered (`whoami`, `billing/credits`,
// `billing/subscriptions`, `usage/summary`). The shapes drift — camelCase or
// snake_case, epoch seconds / milliseconds / ISO timestamps, flat or wrapped
// in `data` — so every field is read defensively and absence stays absence.
//
// The generated snapshot is upstream-owned numbers with no secret in it, so it
// crosses the wire whole and the dashboard reads it verbatim.
//
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/quota.go

import { cmdcodeHeaders } from './fetch.ts';
import type { Fetcher } from '@floway-dev/http';
import type { CmdcodeQuotaEntry, CmdcodeQuotaPlan, CmdcodeQuotaSnapshot, CmdcodeQuotaUsage, CmdcodeQuotaWindow } from '@floway-dev/upstream-cmdcode-shared';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const recordField = (value: Json | null, ...keys: string[]): Json | null => {
  if (value === null) return null;
  for (const key of keys) {
    const found = value[key];
    if (isRecord(found)) return found;
  }
  return null;
};

const numberValue = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const numberField = (value: Json | null, ...keys: string[]): number | null => {
  if (value === null) return null;
  for (const key of keys) {
    const parsed = numberValue(value[key]);
    if (parsed !== null) return parsed;
  }
  return null;
};

const stringField = (value: Json | null, ...keys: string[]): string | null => {
  if (value === null) return null;
  for (const key of keys) {
    const found = value[key];
    if (typeof found === 'string' && found !== '') return found;
  }
  return null;
};

const booleanField = (value: Json | null, ...keys: string[]): boolean => {
  if (value === null) return false;
  for (const key of keys) {
    const found = value[key];
    if (found === true || found === 'true') return true;
  }
  return false;
};

// Epoch seconds, epoch milliseconds, or an ISO 8601 string; normalized to ISO.
const instantField = (value: Json | null, ...keys: string[]): string | null => {
  if (value === null) return null;
  for (const key of keys) {
    const found = value[key];
    if (typeof found === 'string' && found.trim() !== '') {
      const parsed = Date.parse(found);
      if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
      const numeric = Number(found);
      if (Number.isFinite(numeric)) return millisToIso(numeric);
    } else if (typeof found === 'number' && Number.isFinite(found)) {
      return millisToIso(found);
    }
  }
  return null;
};

const millisToIso = (value: number): string | null => {
  if (value <= 0) return null;
  const millis = value < 1e12 ? value * 1000 : value;
  return new Date(millis).toISOString();
};

const readWindow = (value: Json | null): CmdcodeQuotaWindow | null => {
  if (value === null) return null;
  const used = numberField(value, 'used', 'usage', 'usedCredits', 'used_credits') ?? 0;
  const cap = numberField(value, 'cap', 'limit', 'capCredits', 'cap_credits') ?? 0;
  return {
    used,
    cap,
    exceeded: booleanField(value, 'exceeded') || (cap > 0 && used >= cap),
    resetAt: instantField(value, 'resetAt', 'reset_at', 'resetsAt'),
  };
};

const knownPlans: Record<string, { name: string; monthlyCredits: number }> = {
  'individual-go': { name: 'Go', monthlyCredits: 10 },
  'individual-goat': { name: 'GOAT', monthlyCredits: 70 },
  'individual-pro': { name: 'Pro', monthlyCredits: 30 },
  'individual-pro-v1': { name: 'Pro', monthlyCredits: 80 },
  'individual-provider': { name: 'Provider', monthlyCredits: 15 },
  'individual-max': { name: 'Max', monthlyCredits: 150 },
  'individual-ultra': { name: 'Ultra', monthlyCredits: 300 },
  'teams-pro': { name: 'Teams Pro', monthlyCredits: 40 },
};

const planPrefixes = Object.keys(knownPlans).sort((a, b) => b.length - a.length || a.localeCompare(b));

const planInfo = (planId: string): { name: string; monthlyCredits: number } | null => {
  const normalized = planId.toLowerCase().replaceAll('_', '-');
  const prefix = planPrefixes.find(candidate => normalized.startsWith(candidate));
  return prefix === undefined ? null : knownPlans[prefix]!;
};

const buildPlan = (planId: string, data: Json | null): CmdcodeQuotaPlan => {
  const info = planInfo(planId);
  return {
    planId,
    name: info === null ? planId : info.name,
    status: stringField(data, 'status'),
    monthlyCredits: info === null ? null : info.monthlyCredits,
    currentPeriodStart: instantField(data, 'currentPeriodStart', 'current_period_start'),
    currentPeriodEnd: instantField(data, 'currentPeriodEnd', 'current_period_end'),
    cancelAtPeriodEnd: booleanField(data, 'cancelAtPeriodEnd', 'cancel_at_period_end'),
  };
};

const readUsage = (value: Json | null): CmdcodeQuotaUsage | null => {
  if (value === null) return null;
  return {
    totalCount: numberField(value, 'totalCount', 'total_count') ?? 0,
    totalCost: numberField(value, 'totalCost', 'total_cost') ?? 0,
    totalCredits: numberField(value, 'totalCredits', 'total_credits') ?? 0,
    totalTokensIn: numberField(value, 'totalTokensIn', 'total_tokens_in') ?? 0,
    totalTokensOut: numberField(value, 'totalTokensOut', 'total_tokens_out') ?? 0,
    periodBasis: stringField(value, 'periodBasis', 'period_basis'),
  };
};

const unwrapData = (value: Json): Json => recordField(value, 'data') ?? value;

export class CmdcodeApiKeyRejectedError extends Error {
  constructor(status: number, body: string) {
    super(`Command Code API key rejected (HTTP ${status})${body === '' ? '' : `: ${body}`}`);
    this.name = 'CmdcodeApiKeyRejectedError';
  }
}

const quotaGet = async (input: { url: string; apiKey: string; cliVersion?: string | undefined; fetcher: Fetcher }): Promise<Json> => {
  const headers = cmdcodeHeaders(input.apiKey, { cliVersion: input.cliVersion });
  headers.set('Accept', 'application/json');
  const response = await input.fetcher(input.url, { method: 'GET', headers });
  const body = (await response.text()).trim();
  if (response.status === 401 || response.status === 403) {
    throw new CmdcodeApiKeyRejectedError(response.status, body.slice(0, 200));
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 200)}`}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`non-JSON response (HTTP ${response.status})`);
  }
  if (!isRecord(parsed)) throw new Error('quota response is not a JSON object');
  return parsed;
};

const hasData = (snapshot: CmdcodeQuotaSnapshot): boolean =>
  snapshot.monthlyCredits !== null || snapshot.purchasedCredits !== null || snapshot.freeCredits !== null
  || snapshot.fiveHour !== null || snapshot.daily !== null || snapshot.weekly !== null
  || snapshot.plan !== null || snapshot.usage !== null;

// Queries every quota endpoint and merges what answers. A rejected key aborts
// the whole query; other endpoint failures are recorded and survive as long as
// at least one endpoint produced data.
export const fetchCmdcodeQuotaSnapshot = async (input: { apiKey: string; baseUrl: string; cliVersion?: string | undefined; fetcher: Fetcher }): Promise<CmdcodeQuotaEntry> => {
  const base = input.baseUrl.replace(/\/+$/, '');
  const get = (path: string): Promise<Json> => quotaGet({ url: `${base}${path}`, apiKey: input.apiKey, cliVersion: input.cliVersion, fetcher: input.fetcher });
  const failures: string[] = [];

  const snapshot: CmdcodeQuotaSnapshot = {
    monthlyCredits: null,
    purchasedCredits: null,
    freeCredits: null,
    fiveHour: null,
    daily: null,
    weekly: null,
    limited: false,
    exceeded: null,
    belowThreshold: false,
    creditThreshold: null,
    plan: null,
    usage: null,
  };

  let orgId: string | null = null;
  try {
    const who = await get('/v1/whoami?limits=1');
    const org = recordField(who, 'org') ?? recordField(unwrapData(who), 'org');
    orgId = stringField(org, 'id');
  } catch (error) {
    if (error instanceof CmdcodeApiKeyRejectedError) throw error;
    failures.push(`whoami: ${(error as Error).message}`);
  }

  const orgQuery = orgId === null ? '' : `?orgId=${encodeURIComponent(orgId)}`;
  let fallbackPlanId: string | null = null;
  try {
    const creditsResponse = await get(`/v1/billing/credits${orgQuery}`);
    const root = unwrapData(creditsResponse);
    const credits = recordField(creditsResponse, 'credits') ?? recordField(root, 'credits');
    const windows = recordField(creditsResponse, 'windowLimits', 'window_limits') ?? recordField(root, 'windowLimits', 'window_limits');
    if (credits !== null) {
      snapshot.monthlyCredits = numberField(credits, 'monthlyCredits', 'monthly_credits');
      snapshot.purchasedCredits = numberField(credits, 'purchasedCredits', 'purchased_credits');
      snapshot.freeCredits = numberField(credits, 'freeCredits', 'free_credits');
      snapshot.belowThreshold = booleanField(credits, 'belowThreshold', 'below_threshold');
      snapshot.creditThreshold = numberField(credits, 'creditThreshold', 'credit_threshold');
      fallbackPlanId = stringField(credits, 'planId', 'plan_id');
    }
    if (windows !== null) {
      snapshot.limited = booleanField(windows, 'limited');
      snapshot.exceeded = stringField(windows, 'exceeded');
      snapshot.fiveHour = readWindow(recordField(windows, 'fiveHour', 'five_hour', 'rolling5h', '5h'));
      snapshot.daily = readWindow(recordField(windows, 'daily', 'day'));
      snapshot.weekly = readWindow(recordField(windows, 'weekly', 'week'));
    }
  } catch (error) {
    if (error instanceof CmdcodeApiKeyRejectedError) throw error;
    failures.push(`billing/credits: ${(error as Error).message}`);
  }

  try {
    const subscription = await get(`/v1/billing/subscriptions${orgQuery}`);
    const data = recordField(subscription, 'data') ?? recordField(subscription, 'subscription');
    const planId = stringField(data, 'planId', 'plan_id') ?? fallbackPlanId;
    if (data !== null || (planId !== null && planId !== '')) {
      snapshot.plan = buildPlan(planId ?? '', data);
    }
  } catch (error) {
    if (error instanceof CmdcodeApiKeyRejectedError) throw error;
    if (fallbackPlanId !== null && fallbackPlanId !== '') snapshot.plan = buildPlan(fallbackPlanId, null);
    failures.push(`billing/subscriptions: ${(error as Error).message}`);
  }

  const summaryParams = new URLSearchParams();
  if (orgId !== null) summaryParams.set('orgId', orgId);
  if (snapshot.plan?.currentPeriodStart != null) summaryParams.set('since', snapshot.plan.currentPeriodStart);
  const summaryQuery = summaryParams.toString();
  try {
    const usageResponse = await get(`/v1/usage/summary${summaryQuery === '' ? '' : `?${summaryQuery}`}`);
    snapshot.usage = readUsage(unwrapData(usageResponse));
  } catch (error) {
    if (error instanceof CmdcodeApiKeyRejectedError) throw error;
    failures.push(`usage/summary: ${(error as Error).message}`);
  }

  // The API exposes no monthly window; the observed allowance is the remaining
  // balance plus the billing-period spend, and only an estimate is hardcoded.
  if (snapshot.plan !== null && snapshot.monthlyCredits !== null && snapshot.usage !== null) {
    const allowance = snapshot.monthlyCredits + snapshot.usage.totalCredits;
    if (allowance > 0) snapshot.plan.monthlyCredits = allowance;
  }

  if (!hasData(snapshot)) {
    throw new Error(failures.length === 0 ? 'quota endpoints returned no data' : `all quota endpoints failed: ${failures.join('; ')}`);
  }
  return { fetchedAt: Date.now(), data: snapshot, ...(failures.length === 0 ? {} : { failures }) };
};
