import { describe, expect, it } from 'vitest';

import { experientialLabsWebRegistration } from '../src/index';
import { experientialLabsWebEn } from '../src/locales/en';
import { experientialLabsRecord } from './fixture';
import { upstreamWebEn } from '@floway-dev/upstream-web/locales/en';
import { createUpstreamWebTestTranslator } from '@floway-dev/upstream-web/testing';

const t = createUpstreamWebTestTranslator({
  upstreamWeb: upstreamWebEn,
  upstreamVendors: { 'experiential-labs': experientialLabsWebEn },
});

describe('Experiential Labs signals', () => {
  it('reports the daily allowance, key spend cap and credit balance', () => {
    const record = experientialLabsRecord();
    expect(experientialLabsWebRegistration.formatSummary(record, t)).toBe('test');
    expect(experientialLabsWebRegistration.formatPlanLabel?.(record)).toBe('Experiential Labs Pro');
    const signals = experientialLabsWebRegistration.buildSignals!(record, {
      t,
      locale: 'en',
      now: 2000,
      quotaDisplay: 'used',
    });
    expect(signals).toHaveLength(3);
    expect(signals[0]).toMatchObject({ key: 'daily', label: 'Daily allowance' });
    expect(signals[0]!.percent).toBeCloseTo((150 / 700) * 100);
    expect(signals[1]).toMatchObject({ key: 'key', label: 'Key spend cap' });
    expect(signals[1]!.value).toBe('25%');
    expect(signals[1]!.detail).toContain('$7.50 remaining of $10.00');
    expect(signals[2]).toMatchObject({ key: 'balance', percent: null, label: 'Balance', value: '$29.75' });
    expect(signals[2]!.detail).toBe('$31.00 granted · $1.25 used');
  });

  it('has no signals without an observation', () => {
    const record = experientialLabsRecord(null);
    expect(experientialLabsWebRegistration.formatSummary(record, t)).toBe('Experiential Labs');
    expect(experientialLabsWebRegistration.formatPlanLabel?.(record)).toBeNull();
    expect(experientialLabsWebRegistration.buildSignals!(record, {
      t,
      locale: 'en',
      now: 2000,
      quotaDisplay: 'remaining',
    })).toEqual([]);
  });
});
