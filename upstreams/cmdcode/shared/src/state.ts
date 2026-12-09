// Gateway-managed Command Code account state, persisted in
// upstreams.state_json. Writes happen via UpstreamRepo.saveState, which
// read-modify-writes the row and replays the mutator whenever a concurrent
// writer wins.
//
// The credential itself (the API key) lives in config_json: it is the
// operator-visible account identity, and it never rotates on its own the way an
// OAuth refresh token does. What the gateway observes about the account does
// move, so it lives here:
//
// - `account` is the identity /v1/whoami reports (name, email, plan).
// - `quota` is the latest billing snapshot: rolling windows, credit balances,
//   the plan's billing period, and the period's usage aggregate.
//
// Both are upstream-owned values with no secret in them, so they cross the
// wire whole and the dashboard reads them verbatim.

export interface CmdcodeQuotaWindow {
  used: number;
  cap: number;
  exceeded: boolean;
  // ISO 8601 instant, or null when the upstream did not date the reset.
  resetAt: string | null;
}

export interface CmdcodeQuotaPlan {
  planId: string;
  name: string | null;
  status: string | null;
  // The plan's allowance for the model in use, when the upstream let us derive
  // it (remaining balance plus billing-period spend).
  monthlyCredits: number | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface CmdcodeQuotaUsage {
  totalCount: number;
  totalCost: number;
  totalCredits: number;
  totalTokensIn: number;
  totalTokensOut: number;
  periodBasis: string | null;
}

export interface CmdcodeQuotaSnapshot {
  monthlyCredits: number | null;
  purchasedCredits: number | null;
  freeCredits: number | null;
  fiveHour: CmdcodeQuotaWindow | null;
  daily: CmdcodeQuotaWindow | null;
  weekly: CmdcodeQuotaWindow | null;
  limited: boolean;
  // The upstream's name for the exhausted window, if any ("five_hour",
  // "weekly", ...). Non-empty means the account is currently blocked.
  exceeded: string | null;
  belowThreshold: boolean;
  creditThreshold: number | null;
  plan: CmdcodeQuotaPlan | null;
  usage: CmdcodeQuotaUsage | null;
}

export interface CmdcodeQuotaEntry {
  fetchedAt: number;
  data: CmdcodeQuotaSnapshot;
  // Per-endpoint errors from a partially successful query. Absent when every
  // endpoint answered.
  failures?: string[];
}

export interface CmdcodeAccountEntry {
  fetchedAt: number;
  name: string | null;
  email: string | null;
  plan: string | null;
}

export interface CmdcodeUpstreamState {
  account: CmdcodeAccountEntry | null;
  quota: CmdcodeQuotaEntry | null;
}

export const EMPTY_CMDCODE_STATE: CmdcodeUpstreamState = { account: null, quota: null };

const assertClosedObject = (value: unknown, where: string, allowed: readonly string[]): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError(`${where} must be a plain object`);
  const obj = value as Record<string, unknown>;
  const allowedSet = new Set(allowed);
  // state_json round-trips through canonical serialization, so any surviving
  // key is persisted. Reject unknown keys to keep the on-disk shape closed.
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) throw new TypeError(`${where} has unexpected key '${key}'`);
  }
  return obj;
};

const finiteNumberOrNull = (value: unknown, where: string): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${where} must be a finite number or null`);
  return value;
};

const finiteNumber = (value: unknown, where: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${where} must be a finite number`);
  return value;
};

const boolean = (value: unknown, where: string): boolean => {
  if (typeof value !== 'boolean') throw new TypeError(`${where} must be a boolean`);
  return value;
};

const stringOrNull = (value: unknown, where: string): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError(`${where} must be a string or null`);
  return value;
};

const string = (value: unknown, where: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${where} must be a string`);
  return value;
};

const WINDOW_KEYS = ['used', 'cap', 'exceeded', 'resetAt'] as const;
const readQuotaWindow = (value: unknown, where: string): CmdcodeQuotaWindow | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, WINDOW_KEYS);
  return {
    used: finiteNumber(obj.used, `${where}.used`),
    cap: finiteNumber(obj.cap, `${where}.cap`),
    exceeded: boolean(obj.exceeded, `${where}.exceeded`),
    resetAt: stringOrNull(obj.resetAt, `${where}.resetAt`),
  };
};

const PLAN_KEYS = ['planId', 'name', 'status', 'monthlyCredits', 'currentPeriodStart', 'currentPeriodEnd', 'cancelAtPeriodEnd'] as const;
const readQuotaPlan = (value: unknown, where: string): CmdcodeQuotaPlan | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, PLAN_KEYS);
  return {
    planId: string(obj.planId, `${where}.planId`),
    name: stringOrNull(obj.name, `${where}.name`),
    status: stringOrNull(obj.status, `${where}.status`),
    monthlyCredits: finiteNumberOrNull(obj.monthlyCredits, `${where}.monthlyCredits`),
    currentPeriodStart: stringOrNull(obj.currentPeriodStart, `${where}.currentPeriodStart`),
    currentPeriodEnd: stringOrNull(obj.currentPeriodEnd, `${where}.currentPeriodEnd`),
    cancelAtPeriodEnd: boolean(obj.cancelAtPeriodEnd, `${where}.cancelAtPeriodEnd`),
  };
};

const USAGE_KEYS = ['totalCount', 'totalCost', 'totalCredits', 'totalTokensIn', 'totalTokensOut', 'periodBasis'] as const;
const readQuotaUsage = (value: unknown, where: string): CmdcodeQuotaUsage | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, USAGE_KEYS);
  return {
    totalCount: finiteNumber(obj.totalCount, `${where}.totalCount`),
    totalCost: finiteNumber(obj.totalCost, `${where}.totalCost`),
    totalCredits: finiteNumber(obj.totalCredits, `${where}.totalCredits`),
    totalTokensIn: finiteNumber(obj.totalTokensIn, `${where}.totalTokensIn`),
    totalTokensOut: finiteNumber(obj.totalTokensOut, `${where}.totalTokensOut`),
    periodBasis: stringOrNull(obj.periodBasis, `${where}.periodBasis`),
  };
};

const SNAPSHOT_KEYS = ['monthlyCredits', 'purchasedCredits', 'freeCredits', 'fiveHour', 'daily', 'weekly', 'limited', 'exceeded', 'belowThreshold', 'creditThreshold', 'plan', 'usage'] as const;
export const readCmdcodeQuotaSnapshot = (value: unknown, where = 'Cmdcode quota snapshot'): CmdcodeQuotaSnapshot => {
  const obj = assertClosedObject(value, where, SNAPSHOT_KEYS);
  return {
    monthlyCredits: finiteNumberOrNull(obj.monthlyCredits, `${where}.monthlyCredits`),
    purchasedCredits: finiteNumberOrNull(obj.purchasedCredits, `${where}.purchasedCredits`),
    freeCredits: finiteNumberOrNull(obj.freeCredits, `${where}.freeCredits`),
    fiveHour: readQuotaWindow(obj.fiveHour, `${where}.fiveHour`),
    daily: readQuotaWindow(obj.daily, `${where}.daily`),
    weekly: readQuotaWindow(obj.weekly, `${where}.weekly`),
    limited: boolean(obj.limited, `${where}.limited`),
    exceeded: stringOrNull(obj.exceeded, `${where}.exceeded`),
    belowThreshold: boolean(obj.belowThreshold, `${where}.belowThreshold`),
    creditThreshold: finiteNumberOrNull(obj.creditThreshold, `${where}.creditThreshold`),
    plan: readQuotaPlan(obj.plan, `${where}.plan`),
    usage: readQuotaUsage(obj.usage, `${where}.usage`),
  };
};

const QUOTA_ENTRY_KEYS = ['fetchedAt', 'data', 'failures'] as const;
const readQuotaEntry = (value: unknown, where: string): CmdcodeQuotaEntry | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, QUOTA_ENTRY_KEYS);
  const fetchedAt = finiteNumber(obj.fetchedAt, `${where}.fetchedAt`);
  const failures = obj.failures;
  if (failures !== undefined && (!Array.isArray(failures) || failures.some(item => typeof item !== 'string'))) {
    throw new TypeError(`${where}.failures must be an array of strings`);
  }
  return {
    fetchedAt,
    data: readCmdcodeQuotaSnapshot(obj.data, `${where}.data`),
    ...(failures === undefined ? {} : { failures: failures as string[] }),
  };
};

const ACCOUNT_KEYS = ['fetchedAt', 'name', 'email', 'plan'] as const;
const readAccountEntry = (value: unknown, where: string): CmdcodeAccountEntry | null => {
  if (value === null || value === undefined) return null;
  const obj = assertClosedObject(value, where, ACCOUNT_KEYS);
  return {
    fetchedAt: finiteNumber(obj.fetchedAt, `${where}.fetchedAt`),
    name: stringOrNull(obj.name, `${where}.name`),
    email: stringOrNull(obj.email, `${where}.email`),
    plan: stringOrNull(obj.plan, `${where}.plan`),
  };
};

const STATE_KEYS = ['account', 'quota'] as const;

// Reads a stored state document, normalizing absent slots to null on a shallow
// copy. A record that predates a slot carries no key for it; consumers can rely
// on the typed null.
export const readCmdcodeUpstreamState = (value: unknown): CmdcodeUpstreamState => {
  if (value === null || value === undefined) return EMPTY_CMDCODE_STATE;
  const obj = assertClosedObject(value, 'CmdcodeUpstreamState', STATE_KEYS);
  return {
    account: readAccountEntry(obj.account, 'CmdcodeUpstreamState.account'),
    quota: readQuotaEntry(obj.quota, 'CmdcodeUpstreamState.quota'),
  };
};

export function assertCmdcodeUpstreamState(value: unknown): asserts value is CmdcodeUpstreamState {
  readCmdcodeUpstreamState(value);
}
