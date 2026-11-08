import { expect, test } from 'vitest';

import { isModelAllowed, normalizeDisabledPublicModelIds, normalizeEnabledPublicModelIds, normalizeModelFilterMode, parseDisabledPublicModelIdsWire, parseEnabledPublicModelIdsWire } from '../src/disabled-public-models.ts';

test('normalizeDisabledPublicModelIds trims, drops empties, and de-dupes preserving order', () => {
  expect(
    normalizeDisabledPublicModelIds([' gpt-4o ', 'claude', 'gpt-4o', '', '  ', 'claude']),
  ).toEqual(['gpt-4o', 'claude']);
});

test('parseDisabledPublicModelIdsWire rejects non-array and non-string shapes', () => {
  expect(() => parseDisabledPublicModelIdsWire({})).toThrow(Error);
  expect(() => parseDisabledPublicModelIdsWire(['ok', 7])).toThrow(Error);
  expect(parseDisabledPublicModelIdsWire(undefined)).toEqual([]);
});

test('normalizeEnabledPublicModelIds trims, drops empties, and de-dupes preserving order', () => {
  expect(normalizeEnabledPublicModelIds([' gpt-4o ', 'claude', 'gpt-4o', '', '  ', 'claude'])).toEqual(['gpt-4o', 'claude']);
});

test('normalizeEnabledPublicModelIds rejects non-string entries', () => {
  expect(() => normalizeEnabledPublicModelIds([1 as unknown as string])).toThrow('enabledPublicModelIds entries must be strings');
});

test('parseEnabledPublicModelIdsWire treats an absent field as the empty set', () => {
  expect(parseEnabledPublicModelIdsWire(undefined)).toEqual([]);
});

test('parseEnabledPublicModelIdsWire normalizes a present array', () => {
  expect(parseEnabledPublicModelIdsWire([' a ', 'a', 'b'])).toEqual(['a', 'b']);
});

test('parseEnabledPublicModelIdsWire rejects non-array and non-string shapes', () => {
  expect(() => parseEnabledPublicModelIdsWire({})).toThrow('enabled_public_model_ids must be an array of strings');
  expect(() => parseEnabledPublicModelIdsWire(['ok', 7])).toThrow('enabled_public_model_ids entries must be strings');
});

test('normalizeModelFilterMode accepts blacklist and whitelist and defaults undefined', () => {
  expect(normalizeModelFilterMode('blacklist')).toBe('blacklist');
  expect(normalizeModelFilterMode('whitelist')).toBe('whitelist');
  expect(normalizeModelFilterMode(undefined)).toBe('blacklist');
  expect(normalizeModelFilterMode(null)).toBe('blacklist');
});

test('normalizeModelFilterMode rejects invalid mode values', () => {
  expect(() => normalizeModelFilterMode('invalid')).toThrow("model_filter_mode must be 'blacklist' or 'whitelist'");
});

test('isModelAllowed filters models in blacklist mode', () => {
  const target = {
    modelFilterMode: 'blacklist' as const,
    disabledPublicModelIds: ['blocked-model'],
    enabledPublicModelIds: [] as string[],
  };
  expect(isModelAllowed(target, 'allowed-model')).toBe(true);
  expect(isModelAllowed(target, 'blocked-model')).toBe(false);
});

test('isModelAllowed filters models in whitelist mode', () => {
  const target = {
    modelFilterMode: 'whitelist' as const,
    disabledPublicModelIds: [] as string[],
    enabledPublicModelIds: ['allowed-model'],
  };
  expect(isModelAllowed(target, 'allowed-model')).toBe(true);
  expect(isModelAllowed(target, 'other-model')).toBe(false);
});
