export type ModelFilterMode = 'blacklist' | 'whitelist';

export const normalizeModelFilterMode = (value: unknown): ModelFilterMode => {
  if (value === undefined || value === null || value === 'blacklist') return 'blacklist';
  if (value === 'whitelist') return 'whitelist';
  throw new Error(`model_filter_mode must be 'blacklist' or 'whitelist', got ${JSON.stringify(value)}`);
};

export const isModelAllowed = (
  filter: {
    readonly modelFilterMode: ModelFilterMode;
    readonly disabledPublicModelIds: readonly string[] | ReadonlySet<string>;
    readonly enabledPublicModelIds: readonly string[] | ReadonlySet<string>;
  },
  modelId: string,
): boolean => {
  if (filter.modelFilterMode === 'whitelist') {
    return filter.enabledPublicModelIds instanceof Set
      ? filter.enabledPublicModelIds.has(modelId)
      : (filter.enabledPublicModelIds as readonly string[]).includes(modelId);
  }
  return filter.disabledPublicModelIds instanceof Set
    ? !filter.disabledPublicModelIds.has(modelId)
    : !(filter.disabledPublicModelIds as readonly string[]).includes(modelId);
};

// Returns a trimmed, deduplicated copy of `disabledPublicModelIds` in
// first-seen order. Element types are checked at runtime despite the
// `readonly string[]` signature because callers may pass unchecked decoded JSON
// or cloned arrays.
export const normalizeDisabledPublicModelIds = (ids: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') {
      throw new Error(`disabledPublicModelIds entries must be strings, got ${typeof raw}`);
    }
    const id = raw.trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
};

// Defensive copy of `enabledPublicModelIds`: trimmed, with empty entries
// dropped and duplicates removed while preserving first-seen order.
export const normalizeEnabledPublicModelIds = (ids: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') {
      throw new Error(`enabledPublicModelIds entries must be strings, got ${typeof raw}`);
    }
    const id = raw.trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
};

// Wire-form parser for the import path. An absent field means "nothing
// disabled" (older exports predate the column). A present value must be a
// string array.
export const parseDisabledPublicModelIdsWire = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('disabled_public_model_ids must be an array of strings');
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error('disabled_public_model_ids entries must be strings');
  }
  return normalizeDisabledPublicModelIds(value as string[]);
};

export const parseEnabledPublicModelIdsWire = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('enabled_public_model_ids must be an array of strings');
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error('enabled_public_model_ids entries must be strings');
  }
  return normalizeEnabledPublicModelIds(value as string[]);
};
