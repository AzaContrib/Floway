import { describe, expect, test } from 'vitest';

import {
  assertChatGPTUpstreamRecord,
  patchChatGPTConfig,
  readChatGPTUpstreamSnapshotConfig,
  type ChatGPTUpstreamConfig,
} from '../src/config.ts';
import { toUpstreamSnapshot, type UpstreamRecord } from '@floway-dev/upstream';

const goodAccount = { email: 'a@b.com', chatgptAccountId: 'a', chatgptUserId: 'u', planType: 'plus' };
const good: ChatGPTUpstreamConfig = { accounts: [goodAccount] };

const wrap = (config: unknown): UpstreamRecord => ({
  id: 'up', kind: 'chatgpt', name: 'n', enabled: true, usageRefreshIntervalMinutes: 0, sortOrder: 0,
  createdAt: '', updatedAt: '', config: config as UpstreamRecord['config'], state: null,
  optionOverrides: {}, modelFilterMode: 'blacklist', disabledPublicModelIds: [], enabledPublicModelIds: [], proxyFallbackList: [], modelPrefix: null, hue: 210,
});

describe('assertChatGPTUpstreamRecord (config validation)', () => {
  test('accepts complete identity or explicitly null identity fields', () => {
    expect(() => assertChatGPTUpstreamRecord(wrap(good))).not.toThrow();
    expect(() => assertChatGPTUpstreamRecord(wrap({
      accounts: [{ email: null, chatgptAccountId: null, chatgptUserId: null, planType: null }],
    }))).not.toThrow();
  });
  test.each([
    ['account id missing', { accounts: [{ ...goodAccount, chatgptAccountId: undefined }] }],
    ['multiple accounts (v1 invariant)', { accounts: [goodAccount, { ...goodAccount, chatgptAccountId: 'b' }] }],
  ])('rejects %s', (_label, value) => {
    expect(() => assertChatGPTUpstreamRecord(wrap(value))).toThrow();
  });
});

describe('patchChatGPTConfig', () => {
  test('replaces reservations independently of identity edits and clears them with an empty map', () => {
    const capacityReservations = { premium: { primary: 10, secondary: 100 }, codex: { primary: 0 } };
    const reserved = patchChatGPTConfig(good, { capacityReservations });
    expect(reserved).toEqual({ ...good, capacityReservations });
    const edited = patchChatGPTConfig(reserved, { accounts: [{ email: null }] });
    expect(edited.capacityReservations).toEqual(capacityReservations);
    expect(patchChatGPTConfig(edited, { capacityReservations: {} })).toEqual({
      accounts: [{ ...goodAccount, email: null }], capacityReservations: {},
    });
  });

  test.each<[unknown]>([
    [null], [[]], [{ constructor: {} }], [{ '': {} }], [{ premium: { weekly: 10 } }],
    [{ premium: { primary: '10' } }], [{ premium: { secondary: -1 } }],
    [{ premium: { primary: 101 } }], [{ premium: { secondary: 0.5 } }],
  ])('rejects invalid reservations on create and patch: %j', capacityReservations => {
    expect(() => assertChatGPTUpstreamRecord(wrap({ ...good, capacityReservations }))).toThrow(/capacityReservations/);
    expect(() => patchChatGPTConfig(good, { capacityReservations })).toThrow(/capacityReservations/);
  });

  test('replaces autoQuotaRefresh independently of reservations and identity edits', () => {
    const autoQuotaRefresh = { enabled: true, model: 'gpt-6-luna' };
    const updated = patchChatGPTConfig(good, { autoQuotaRefresh });
    expect(updated).toEqual({ ...good, autoQuotaRefresh });
    const withReservations = patchChatGPTConfig(updated, { capacityReservations: { codex: { primary: 10 } } });
    expect(withReservations.autoQuotaRefresh).toEqual(autoQuotaRefresh);
    expect(withReservations.capacityReservations).toEqual({ codex: { primary: 10 } });
    expect(patchChatGPTConfig(withReservations, { autoQuotaRefresh: { enabled: false } }).autoQuotaRefresh)
      .toEqual({ enabled: false });
  });

  test.each<[unknown]>([
    [null], [[]], [{}], [{ enabled: 'yes' }], [{ enabled: true, extra: 1 }],
    [{ enabled: true, model: '' }], [{ enabled: true, model: ' gpt-6-luna ' }],
  ])('rejects invalid autoQuotaRefresh on create and patch: %j', autoQuotaRefresh => {
    expect(() => assertChatGPTUpstreamRecord(wrap({ ...good, autoQuotaRefresh }))).toThrow(/autoQuotaRefresh/);
    expect(() => patchChatGPTConfig(good, { autoQuotaRefresh })).toThrow(/autoQuotaRefresh/);
  });

  test('preserves a null account ID and rejects account ID changes', () => {
    const withoutAccountId: ChatGPTUpstreamConfig = {
      accounts: [{ ...goodAccount, chatgptAccountId: null }],
    };
    expect(patchChatGPTConfig(withoutAccountId, {
      accounts: [{ chatgptAccountId: null, email: null }],
    }).accounts[0].chatgptAccountId).toBeNull();
    expect(() => patchChatGPTConfig(withoutAccountId, {
      accounts: [{ chatgptAccountId: 'other' }],
    })).toThrow();
    expect(() => patchChatGPTConfig(good, {
      accounts: [{ chatgptAccountId: null }],
    })).toThrow();
  });

  test.each([
    ['unknown account field', { accounts: [{ refresh_token: 'secret' }] }],
  ])('rejects %s', (_label, patch) => {
    expect(() => patchChatGPTConfig(good, patch)).toThrow();
  });
});

describe('readChatGPTUpstreamSnapshotConfig', () => {
  test('memoizes config validation per UpstreamSnapshot via WeakMap', () => {
    let accountsReads = 0;
    const instrumentedConfig = Object.defineProperty({}, 'accounts', {
      enumerable: true,
      get: () => {
        accountsReads += 1;
        return [goodAccount];
      },
    });
    const snapshot = toUpstreamSnapshot({ ...wrap(instrumentedConfig), version: 1 });

    const first = readChatGPTUpstreamSnapshotConfig(snapshot);
    const readsAfterFirst = accountsReads;
    const second = readChatGPTUpstreamSnapshotConfig(snapshot);

    expect(readsAfterFirst).toBeGreaterThan(0);
    expect(accountsReads).toBe(readsAfterFirst);
    expect(second).toBe(first);

    const wrongKind = toUpstreamSnapshot({ ...wrap(good), kind: 'custom', version: 1 });
    expect(() => readChatGPTUpstreamSnapshotConfig(wrongKind)).toThrow(TypeError);
  });
});
