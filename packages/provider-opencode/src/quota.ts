// OpenCode Go subscription quota.
//
// The Go plan reports three subscription-wide windows on /v1/usage. They are
// percentages, not model balances, and every window must be present for the
// snapshot to be usable.
//
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/admin/model_quotas.go

import type { OpencodeUpstreamConfig } from './config.ts';
import { opencodeFetchUsage } from './fetch.ts';
import { readOpencodeQuotaSnapshot, type OpencodeQuotaEntry } from './state.ts';
import type { Fetcher } from '@floway-dev/provider';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export class OpencodeApiKeyRejectedError extends Error {
  constructor(status: number, body: string) {
    super(`OpenCode API key rejected (HTTP ${status})${body === '' ? '' : `: ${body}`}`);
    this.name = 'OpencodeApiKeyRejectedError';
  }
}

const percent = (value: unknown, where: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${where} must be a percentage between 0 and 100`);
  }
  return value;
};

const instant = (value: unknown, where: string): string => {
  if (typeof value !== 'string') throw new Error(`${where} must be an ISO 8601 instant`);
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) throw new Error(`${where} must be an ISO 8601 instant`);
  return new Date(millis).toISOString();
};

const status = (value: unknown, where: string): 'ok' | 'rate-limited' => {
  if (value !== 'ok' && value !== 'rate-limited') throw new Error(`${where} must be "ok" or "rate-limited"`);
  return value;
};

const window = (value: unknown, where: string): { status: 'ok' | 'rate-limited'; usedPercent: number; remainingPercent: number; resetsAt: string } => {
  if (!isRecord(value)) throw new Error(`${where} must be an object`);
  const usedPercent = percent(value.percent, `${where}.percent`);
  return {
    status: status(value.status, `${where}.status`),
    usedPercent,
    remainingPercent: 100 - usedPercent,
    resetsAt: instant(value.resetsAt, `${where}.resetsAt`),
  };
};

// Reads the Go plan's /v1/usage answer. Every window is required: a partial
// answer is reported as a failure rather than a snapshot with holes.
export const fetchOpencodeQuota = async (config: OpencodeUpstreamConfig, fetcher: Fetcher): Promise<OpencodeQuotaEntry> => {
  const response = await opencodeFetchUsage(config, fetcher);
  const body = (await response.text()).trim();
  if (response.status === 401 || response.status === 403) {
    throw new OpencodeApiKeyRejectedError(response.status, body.slice(0, 200));
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 200)}`}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`non-JSON usage response (HTTP ${response.status})`);
  }
  if (!isRecord(parsed) || !isRecord(parsed.usage)) throw new Error('usage response is missing its usage object');
  const data = readOpencodeQuotaSnapshot({
    rolling: window(parsed.usage.rolling, 'usage.rolling'),
    weekly: window(parsed.usage.weekly, 'usage.weekly'),
    monthly: window(parsed.usage.monthly, 'usage.monthly'),
  });
  return { fetchedAt: Date.now(), data };
};
