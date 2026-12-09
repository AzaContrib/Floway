import { describe, expect, it } from 'vitest';

import { EMPTY_CMDCODE_STATE, readCmdcodeUpstreamState } from '../src/state.ts';

describe('readCmdcodeUpstreamState', () => {
  it('normalizes absent slots to null', () => {
    expect(readCmdcodeUpstreamState({})).toEqual(EMPTY_CMDCODE_STATE);
  });

  it('round-trips an account and quota snapshot', () => {
    const state = {
      account: { fetchedAt: 1, name: 'Ada', email: 'ada@example.com', plan: 'Pro' },
      quota: {
        fetchedAt: 2,
        data: {
          monthlyCredits: 30,
          purchasedCredits: 0,
          freeCredits: null,
          fiveHour: { used: 1, cap: 10, exceeded: false, resetAt: null },
          daily: null,
          weekly: null,
          limited: false,
          exceeded: null,
          belowThreshold: false,
          creditThreshold: null,
          plan: null,
          usage: null,
        },
      },
    };
    expect(readCmdcodeUpstreamState(state)).toEqual(state);
  });

  it('rejects unknown keys so the persisted shape stays closed', () => {
    expect(() => readCmdcodeUpstreamState({ account: null, quota: null, extra: 1 })).toThrow(/unexpected key/);
  });
});
