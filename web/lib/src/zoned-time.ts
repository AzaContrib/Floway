// Wall-clock readings in an explicit IANA zone. `Date` getters and setters
// only know the browser zone, so a per-user zone needs its parts read through
// `Intl` and wall times converted back to epochs here.

export interface ZoneDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partNumber = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number => {
  const value = parts.find(candidate => candidate.type === type)?.value;
  const number = value === undefined ? Number.NaN : Number(value);
  if (!Number.isFinite(number)) throw new Error(`Timezone formatter omitted ${type}`);
  return number;
};

export const timeZoneParts = (ms: number, timeZone: string): ZoneDateTimeParts => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  return {
    year: partNumber(parts, 'year'),
    month: partNumber(parts, 'month'),
    day: partNumber(parts, 'day'),
    hour: partNumber(parts, 'hour'),
    minute: partNumber(parts, 'minute'),
    second: partNumber(parts, 'second'),
  };
};

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

export const timeZoneDateString = (ms: number, timeZone: string): string => {
  const { year, month, day } = timeZoneParts(ms, timeZone);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
};

const wallClockMs = ({ year, month, day, hour, minute, second }: ZoneDateTimeParts): number =>
  Date.UTC(year, month - 1, day, hour, minute, second);

// Signed distance from UTC to the zone's wall clock at an instant.
const zoneOffsetMs = (ms: number, timeZone: string): number =>
  wallClockMs(timeZoneParts(ms, timeZone)) - Math.floor(ms / 1000) * 1000;

// The `getTimezoneOffset` reading for a zone: minutes to add to the wall
// clock to reach UTC, so the sign matches the browser-zone reading callers
// already send as `timezone_offset_minutes`.
export const timeZoneOffsetMinutes = (ms: number, timeZone: string): number =>
  -Math.round(zoneOffsetMs(ms, timeZone) / 60_000);

// The epoch for a wall-clock reading in a zone. The offset is read twice:
// the first guess can land across a DST transition from the reading itself,
// and a skipped wall time normalizes forward past the gap, as `Date` setters
// do in the browser zone.
export const zonedEpochMs = (parts: ZoneDateTimeParts, timeZone: string): number => {
  const wall = wallClockMs(parts);
  const first = wall - zoneOffsetMs(wall, timeZone);
  return wall - zoneOffsetMs(first, timeZone);
};
