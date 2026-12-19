import { isObject, isUnsafeObjectKey } from '@floway-dev/upstream-chatgpt-shared';

export const RESERVATION_WINDOWS = ['primary', 'secondary'] as const;
export type ReservationWindow = (typeof RESERVATION_WINDOWS)[number];

export type ReservationSettingsDraft = Partial<Record<ReservationWindow, number | string>>;
export type ReservationMapDraft = Record<string, ReservationSettingsDraft>;
export type CapacityReservationMap = Record<string, { primary?: number; secondary?: number }>;

export const DEFAULT_RESERVATION_LIMIT = 'codex';

export const isReservationLimitName = (value: string): boolean =>
  value !== '' && value.trim() === value && !isUnsafeObjectKey(value);

export const reservationMapDraft = (value: unknown): ReservationMapDraft => {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([limit, settings]) => [
    limit,
    isObject(settings) ? { ...settings } as ReservationSettingsDraft : {},
  ]));
};

// `null` is invalid, `undefined` is disabled, a whole number 0..100 is the reserve.
export const parseReservationPercent = (value: unknown): number | undefined | null => {
  if (value === undefined) return undefined;
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const number = Number(trimmed);
  return number <= 100 ? number : null;
};

export const validateReservationMap = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!isObject(value)) return false;
  for (const [limit, settings] of Object.entries(value)) {
    if (!isReservationLimitName(limit)) return false;
    if (!isObject(settings)) return false;
    for (const [window, percent] of Object.entries(settings)) {
      if (window !== 'primary' && window !== 'secondary') return false;
      if (parseReservationPercent(percent) === null) return false;
    }
  }
  return true;
};

export const normalizeReservationMap = (
  value: unknown,
): { ok: true; value: CapacityReservationMap } | { ok: false } => {
  if (!validateReservationMap(value)) return { ok: false };
  if (value === undefined) return { ok: true, value: {} };
  const normalized: CapacityReservationMap = {};
  for (const [limit, settings] of Object.entries(value as ReservationMapDraft)) {
    const next: { primary?: number; secondary?: number } = {};
    for (const window of RESERVATION_WINDOWS) {
      const parsed = parseReservationPercent(settings[window]);
      if (parsed !== undefined && parsed !== null && parsed > 0) next[window] = parsed;
    }
    if (Object.keys(next).length > 0) normalized[limit] = next;
  }
  return { ok: true, value: normalized };
};
