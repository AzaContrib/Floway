import { createSnapshotConfigReader, type UpstreamRecord } from '@floway-dev/upstream';
import { assertAllowedObjectKeys, assertStringOrNull, isUnsafeObjectKey, requireObject } from '@floway-dev/upstream-chatgpt-shared';

// One ChatGPT account's operator-managed identity, derived from explicit import
// fields and whatever claims the supplied tokens happen to carry. Mutating
// credentials (refresh_token, access_token, credential health) live in
// ChatGPTUpstreamState instead.
//
// Every field is nullable because an import source may know none of them: an
// opaque access token carries no claims, and an operator holding only a bearer
// has nothing else to type in. `null` is the recorded absence — the field is
// always present in the persisted document, never omitted.
export interface ChatGPTAccountIdentity {
  email: string | null;
  chatgptAccountId: string | null;
  chatgptUserId: string | null;
  planType: string | null;
}

// ChatGPT config is an account pool. v1 always carries exactly one entry —
// typed as a 1-tuple so callers can index accounts[0] without a nullable
// cushion. The wire shape stays array-of-accounts so a future fan-out /
// round-robin pool feature can widen the tuple without a schema migration;
// ordering is operator-controlled and stable.
export interface ChatGPTAutoQuotaRefreshConfig {
  enabled: boolean;
  model?: string;
}

export interface ChatGPTUpstreamConfig {
  accounts: [ChatGPTAccountIdentity];
  capacityReservations?: Record<string, { primary?: number; secondary?: number }>;
  autoQuotaRefresh?: ChatGPTAutoQuotaRefreshConfig;
}

export type ChatGPTUpstreamRecord = UpstreamRecord & {
  kind: 'chatgpt';
  config: ChatGPTUpstreamConfig;
};

const IDENTITY_KEYS: readonly (keyof ChatGPTAccountIdentity)[] = ['email', 'chatgptAccountId', 'chatgptUserId', 'planType'];

const CONFIG_KEYS_SET: ReadonlySet<string> = new Set(['accounts', 'capacityReservations', 'autoQuotaRefresh']);
const AUTO_QUOTA_REFRESH_KEYS_SET: ReadonlySet<string> = new Set(['enabled', 'model']);
function assertAutoQuotaRefresh(value: unknown): asserts value is ChatGPTAutoQuotaRefreshConfig {
  const settings = assertAllowedObjectKeys(value, 'ChatGPT autoQuotaRefresh', AUTO_QUOTA_REFRESH_KEYS_SET);
  if (typeof settings.enabled !== 'boolean') {
    throw new TypeError('ChatGPT autoQuotaRefresh.enabled must be a boolean');
  }
  if (settings.model !== undefined && (typeof settings.model !== 'string' || settings.model.trim() === '' || settings.model.trim() !== settings.model)) {
    throw new TypeError('ChatGPT autoQuotaRefresh.model must be a non-empty trimmed string');
  }
}
function assertReservations(value: unknown): asserts value is NonNullable<ChatGPTUpstreamConfig['capacityReservations']> {
  const reservations = requireObject(value, 'ChatGPT capacityReservations');
  for (const [limit, windows] of Object.entries(reservations)) {
    if (!limit || limit.trim() !== limit || isUnsafeObjectKey(limit)) {
      throw new TypeError(`Invalid ChatGPT capacityReservations limit '${limit}'`);
    }
    const where = `ChatGPT capacityReservations.${limit}`;
    const settings = requireObject(windows, where);
    for (const [window, percent] of Object.entries(settings)) {
      if (window !== 'primary' && window !== 'secondary') throw new TypeError(`${where} has unexpected key '${window}'`);
      if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 0 || percent > 100) {
        throw new TypeError(`${where}.${window} must be an integer from 0 to 100`);
      }
    }
  }
}
const IDENTITY_KEYS_SET: ReadonlySet<string> = new Set(IDENTITY_KEYS);

// The generic upstream PATCH may correct display metadata an import could not
// infer, but `chatgptAccountId` is the join key between config and state, so
// changing it would orphan the stored credential. It may only be restated as
// what it already is; moving to a different account means re-importing.
export const patchChatGPTConfig = (
  current: ChatGPTUpstreamConfig,
  patch: Record<string, unknown>,
): ChatGPTUpstreamConfig => {
  assertAllowedObjectKeys(patch, 'ChatGPT config metadata patch', CONFIG_KEYS_SET);
  // Replace the entire map when supplied, so removing a limit in the editor clears it.
  let config = current;
  if (patch.capacityReservations !== undefined) {
    assertReservations(patch.capacityReservations);
    config = { ...config, capacityReservations: patch.capacityReservations };
  }
  if (patch.autoQuotaRefresh !== undefined) {
    assertAutoQuotaRefresh(patch.autoQuotaRefresh);
    config = { ...config, autoQuotaRefresh: patch.autoQuotaRefresh };
  }
  if (patch.accounts === undefined) return config;
  if (!Array.isArray(patch.accounts) || patch.accounts.length !== 1) {
    throw new TypeError('ChatGPT config metadata patch accounts must hold exactly one account');
  }
  const accountPatch = assertAllowedObjectKeys(patch.accounts[0], 'ChatGPT config metadata patch account', IDENTITY_KEYS_SET);
  if (accountPatch.chatgptAccountId !== undefined) {
    assertStringOrNull(accountPatch.chatgptAccountId, 'ChatGPT config metadata patch chatgptAccountId');
    if (accountPatch.chatgptAccountId !== current.accounts[0].chatgptAccountId) {
      throw new TypeError('ChatGPT account ID can only be changed by re-importing credentials');
    }
  }

  const next = { ...current.accounts[0] };
  for (const key of ['email', 'chatgptUserId', 'planType'] as const) {
    const value = accountPatch[key];
    if (value === undefined) continue;
    assertStringOrNull(value, `ChatGPT config metadata patch ${key}`);
    next[key] = value;
  }
  return { ...config, accounts: [next] };
};

export function assertChatGPTUpstreamConfig(value: unknown): asserts value is ChatGPTUpstreamConfig {
  // config_json round-trips through canonical serialization, so any surviving
  // key is persisted. Reject unknown keys to keep the on-disk shape closed.
  const obj = assertAllowedObjectKeys(value, 'ChatGPTUpstreamConfig', CONFIG_KEYS_SET);
  if (obj.capacityReservations !== undefined) assertReservations(obj.capacityReservations);
  if (obj.autoQuotaRefresh !== undefined) assertAutoQuotaRefresh(obj.autoQuotaRefresh);
  if (!Array.isArray(obj.accounts)) {
    throw new TypeError('ChatGPTUpstreamConfig.accounts must be an array');
  }
  if (obj.accounts.length !== 1) {
    throw new TypeError(`ChatGPTUpstreamConfig.accounts must hold exactly one account (got ${obj.accounts.length})`);
  }
  for (let i = 0; i < obj.accounts.length; i++) {
    const where = `ChatGPTUpstreamConfig.accounts[${i}]`;
    const acc = assertAllowedObjectKeys(obj.accounts[i], where, IDENTITY_KEYS_SET);
    for (const key of IDENTITY_KEYS) {
      assertStringOrNull(acc[key], `${where}.${key}`);
    }
  }
}

// Validates and memoizes `upstream.config` per `UpstreamSnapshot` instance so
// `load-account` and `capture-quota` do not re-validate the same request config.
export const readChatGPTUpstreamSnapshotConfig = createSnapshotConfigReader('chatgpt', config => {
  assertChatGPTUpstreamConfig(config);
  return config;
});

export function assertChatGPTUpstreamRecord(record: UpstreamRecord): asserts record is ChatGPTUpstreamRecord {
  if (record.kind !== 'chatgpt') {
    throw new TypeError(`Expected upstream kind 'chatgpt', got '${record.kind}'`);
  }
  assertChatGPTUpstreamConfig(record.config);
}
