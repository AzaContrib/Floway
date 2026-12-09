// Gateway-managed OpenCode account state, persisted in upstreams.state_json.
//
// The API key is the credential and lives in config_json. What moves is the
// Go plan's subscription-wide usage: rolling, weekly and monthly windows with
// their status, percentage and reset instant, read from /v1/usage.
//
// https://github.com/jasonxu114514/opencode2api/blob/main/internal/admin/model_quotas.go

export type OpencodeQuotaStatus = 'ok' | 'rate-limited';

export interface OpencodeQuotaWindow {
  status: OpencodeQuotaStatus;
  usedPercent: number;
  remainingPercent: number;
  // ISO 8601 instant.
  resetsAt: string;
}

export interface OpencodeQuotaSnapshot {
  rolling: OpencodeQuotaWindow;
  weekly: OpencodeQuotaWindow;
  monthly: OpencodeQuotaWindow;
}

export interface OpencodeQuotaEntry {
  fetchedAt: number;
  data: OpencodeQuotaSnapshot;
}

export interface OpencodeUpstreamState {
  quota: OpencodeQuotaEntry | null;
}

export const EMPTY_OPENCODE_STATE: OpencodeUpstreamState = { quota: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertClosedObject = (value: unknown, where: string, allowed: readonly string[]): Record<string, unknown> => {
  if (!isRecord(value)) throw new TypeError(`${where} must be a plain object`);
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) throw new TypeError(`${where} has unexpected key '${key}'`);
  }
  return value;
};

const finitePercent = (value: unknown, where: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new TypeError(`${where} must be a number between 0 and 100`);
  }
  return value;
};

const instant = (value: unknown, where: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${where} must be a string`);
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) throw new TypeError(`${where} must be an ISO 8601 instant`);
  return new Date(millis).toISOString();
};

const quotaStatus = (value: unknown, where: string): OpencodeQuotaStatus => {
  if (value !== 'ok' && value !== 'rate-limited') throw new TypeError(`${where} must be "ok" or "rate-limited"`);
  return value;
};

const WINDOW_KEYS = ['status', 'usedPercent', 'remainingPercent', 'resetsAt'] as const;
export const readOpencodeQuotaWindow = (value: unknown, where: string): OpencodeQuotaWindow => {
  const obj = assertClosedObject(value, where, WINDOW_KEYS);
  return {
    status: quotaStatus(obj.status, `${where}.status`),
    usedPercent: finitePercent(obj.usedPercent, `${where}.usedPercent`),
    remainingPercent: finitePercent(obj.remainingPercent, `${where}.remainingPercent`),
    resetsAt: instant(obj.resetsAt, `${where}.resetsAt`),
  };
};

const SNAPSHOT_KEYS = ['rolling', 'weekly', 'monthly'] as const;
export const readOpencodeQuotaSnapshot = (value: unknown, where = 'OpenCode quota snapshot'): OpencodeQuotaSnapshot => {
  const obj = assertClosedObject(value, where, SNAPSHOT_KEYS);
  return {
    rolling: readOpencodeQuotaWindow(obj.rolling, `${where}.rolling`),
    weekly: readOpencodeQuotaWindow(obj.weekly, `${where}.weekly`),
    monthly: readOpencodeQuotaWindow(obj.monthly, `${where}.monthly`),
  };
};

const ENTRY_KEYS = ['fetchedAt', 'data'] as const;
const readQuotaEntry = (value: unknown, where: string): OpencodeQuotaEntry | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, ENTRY_KEYS);
  if (typeof obj.fetchedAt !== 'number' || !Number.isFinite(obj.fetchedAt)) throw new TypeError(`${where}.fetchedAt must be a finite number`);
  return { fetchedAt: obj.fetchedAt, data: readOpencodeQuotaSnapshot(obj.data, `${where}.data`) };
};

const STATE_KEYS = ['quota'] as const;
export const readOpencodeUpstreamState = (value: unknown): OpencodeUpstreamState => {
  if (value === null || value === undefined) return EMPTY_OPENCODE_STATE;
  const obj = assertClosedObject(value, 'OpencodeUpstreamState', STATE_KEYS);
  return { quota: readQuotaEntry(obj.quota, 'OpencodeUpstreamState.quota') };
};

export function assertOpencodeUpstreamState(value: unknown): asserts value is OpencodeUpstreamState {
  readOpencodeUpstreamState(value);
}
