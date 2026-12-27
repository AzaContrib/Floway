import { isObject } from '@floway-dev/upstream-chatgpt-shared';

export interface AutoQuotaRefreshConfig {
  enabled: boolean;
  model?: string;
}

export const validateAutoQuotaRefresh = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!isObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (key !== 'enabled' && key !== 'model') return false;
  }
  if (typeof value.enabled !== 'boolean') return false;
  if (value.model !== undefined && typeof value.model !== 'string') return false;
  return true;
};

export const normalizeAutoQuotaRefresh = (
  value: unknown,
): { ok: true; value: AutoQuotaRefreshConfig } | { ok: false } => {
  if (!validateAutoQuotaRefresh(value)) return { ok: false };
  if (value === undefined) return { ok: true, value: { enabled: false } };
  const raw = value as { enabled: boolean; model?: string };
  const trimmedModel = raw.model?.trim();
  if (trimmedModel === undefined || trimmedModel === '') {
    return { ok: true, value: { enabled: raw.enabled } };
  }
  return { ok: true, value: { enabled: raw.enabled, model: trimmedModel } };
};
