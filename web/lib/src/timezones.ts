// The zone names the settings picker offers. `Intl.supportedValuesOf` is
// the runtime's own IANA list; the browser zone and any saved value are
// unioned in so a picker opening on an older runtime still shows (and can
// keep) the zone the account already has.
export const browserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

export const supportedTimeZones = (extra: readonly (string | null | undefined)[]): string[] => {
  const listed = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set([browserTimeZone(), ...listed, ...extra.filter((zone): zone is string => zone !== null && zone !== undefined)])].sort();
};
