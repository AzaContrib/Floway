import { describe, expect, it } from 'vitest';

import { EMPTY_OPENCODE_STATE, readOpencodeUpstreamState } from '../src/state.ts';

describe('readOpencodeUpstreamState', () => {
  it('normalizes an absent quota to null', () => {
    expect(readOpencodeUpstreamState({})).toEqual(EMPTY_OPENCODE_STATE);
  });

  it('round-trips a quota entry', () => {
    const state = {
      quota: {
        fetchedAt: 1,
        data: {
          rolling: { status: 'ok', usedPercent: 1, remainingPercent: 99, resetsAt: '2026-12-09T12:13:43.000Z' },
          weekly: { status: 'rate-limited', usedPercent: 100, remainingPercent: 0, resetsAt: '2026-12-14T00:00:00.000Z' },
          monthly: { status: 'ok', usedPercent: 0, remainingPercent: 100, resetsAt: '2027-01-09T00:00:18.000Z' },
        },
      },
    };
    expect(readOpencodeUpstreamState(state)).toEqual(state);
  });

  it('rejects unknown keys so the persisted shape stays closed', () => {
    expect(() => readOpencodeUpstreamState({ quota: null, extra: 1 })).toThrow(/unexpected key/);
  });
});
