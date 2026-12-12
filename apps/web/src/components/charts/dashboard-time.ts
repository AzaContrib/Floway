import { calendarDate, nextCalendarDate, parseCalendarDate, validateCalendarRange, type CalendarDateRange } from '../../lib/calendar-date';
import { numericDateTime, numericTime } from '../../lib/format-time';
import { browserTimeZone } from '../../lib/timezones';
import { timeZoneDateString, timeZoneOffsetMinutes, timeZoneParts, zonedEpochMs, type ZoneDateTimeParts } from '../../lib/zoned-time';
import {
  createTelemetryBucket,
  isTelemetryHourlyBucket,
  TELEMETRY_HOUR_MS,
  telemetryDayOrdinal,
  telemetryHourBucketSizes,
  telemetryHourKey,
  type TelemetryBucketGranularity,
} from '@floway-dev/protocols/browser';

export type DashboardPreset = 'today' | '7d' | '30d';
export type DashboardRange = DashboardPreset | CalendarDateRange;
export type DashboardGranularity = Exclude<TelemetryBucketGranularity, 'all' | 'week' | 'month' | 'year'>;

export interface DashboardBucketFrame {
  date: Date;
  key: string;
  start: number;
  end: number;
}

export interface ChartBucket extends DashboardBucketFrame { label: string }

const local4hStart = (date: Date) => {
  const aligned = new Date(date);
  aligned.setHours(aligned.getHours() - aligned.getHours() % 4, 0, 0, 0);
  return aligned;
};
// Wall-clock fields can be added in a UTC vessel, where overflow (hour 25,
// day 32) rolls over on its own; converting the vessel back through
// `zonedEpochMs` lands the reading in the target zone. Only the zoned paths
// below pay for this — an unset preference keeps the browser-zone setters.
const zonedFromUtcVessel = (ms: number, timeZone: string): number => {
  const vessel = new Date(ms);
  const parts: ZoneDateTimeParts = {
    year: vessel.getUTCFullYear(),
    month: vessel.getUTCMonth() + 1,
    day: vessel.getUTCDate(),
    hour: vessel.getUTCHours(),
    minute: vessel.getUTCMinutes(),
    second: vessel.getUTCSeconds(),
  };
  return zonedEpochMs(parts, timeZone);
};

const zonedMidnight = (date: string, timeZone: string): number => {
  const [year, month, day] = date.split('-').map(Number);
  return zonedEpochMs({ year: year!, month: month!, day: day!, hour: 0, minute: 0, second: 0 }, timeZone);
};
const AUTO_BUCKET_TARGET = 48;
const AUTO_GRANULARITIES: DashboardGranularity[] = [...Object.keys(telemetryHourBucketSizes) as Array<keyof typeof telemetryHourBucketSizes>, 'day'];

export const validateDashboardInterval = (start: number, end: number): void => {
  telemetryHourKey(start);
  telemetryHourKey(end);
  if (start >= end) throw new RangeError('The end of a telemetry interval must be later than its start');
};

export const dashboardInterval = (range: DashboardRange, nowMs: number, timeZone?: string): { start: number; end: number } => {
  if (typeof range !== 'string') {
    validateCalendarRange(range);
    if (timeZone !== undefined) {
      return {
        start: Math.ceil(zonedMidnight(range.start, timeZone) / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS,
        end: Math.ceil(zonedMidnight(nextCalendarDate(range.end), timeZone) / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS,
      };
    }
    return {
      start: Math.ceil(parseCalendarDate(range.start).getTime() / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS,
      end: Math.ceil(parseCalendarDate(nextCalendarDate(range.end)).getTime() / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS,
    };
  }
  const end = Math.floor(nowMs / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS + TELEMETRY_HOUR_MS;
  if (range === 'today') return { start: end - 24 * TELEMETRY_HOUR_MS, end };
  if (timeZone !== undefined) {
    const parts = timeZoneParts(nowMs, timeZone);
    const startWall = range === '7d'
      ? Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour - parts.hour % 4 - 41 * 4)
      : Date.UTC(parts.year, parts.month - 1, parts.day - 29);
    return { start: Math.ceil(zonedFromUtcVessel(startWall, timeZone) / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS, end };
  }
  const start = range === '7d' ? local4hStart(new Date(nowMs)) : new Date(nowMs);
  if (range === '7d') start.setHours(start.getHours() - 41 * 4);
  else {
    start.setDate(start.getDate() - 29);
    start.setHours(0, 0, 0, 0);
  }
  return { start: Math.ceil(start.getTime() / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS, end };
};

export const dashboardRangeIsCurrent = (range: DashboardRange, nowMs: number, timeZone?: string): boolean => {
  if (typeof range === 'string') return true;
  const today = timeZone === undefined ? calendarDate(new Date(nowMs)) : timeZoneDateString(nowMs, timeZone);
  return range.start <= today && today <= range.end;
};

export const sameDashboardRange = (left: DashboardRange, right: DashboardRange): boolean =>
  typeof left === 'string' || typeof right === 'string'
    ? left === right
    : left.start === right.start && left.end === right.end;

const floorCalendarBucket = (ms: number, granularity: DashboardGranularity, timeZone?: string): Date => {
  if (granularity === 'hour') return new Date(Math.floor(ms / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS);
  if (timeZone !== undefined) {
    const parts = timeZoneParts(ms, timeZone);
    return new Date(zonedEpochMs(isTelemetryHourlyBucket(granularity)
      ? { ...parts, hour: parts.hour - parts.hour % telemetryHourBucketSizes[granularity], minute: 0, second: 0 }
      : { ...parts, hour: 0, minute: 0, second: 0 }, timeZone));
  }
  const date = new Date(ms);
  if (isTelemetryHourlyBucket(granularity)) {
    const hours = telemetryHourBucketSizes[granularity];
    date.setHours(date.getHours() - date.getHours() % hours, 0, 0, 0);
  } else {
    date.setHours(0, 0, 0, 0);
  }
  return date;
};

const nextCalendarBucket = (date: Date, granularity: DashboardGranularity, origin: Date, timeZone?: string): Date => {
  const next = new Date(date);
  if (granularity === 'hour') return new Date(date.getTime() + TELEMETRY_HOUR_MS);
  if (timeZone !== undefined) {
    const parts = timeZoneParts(date.getTime(), timeZone);
    if (isTelemetryHourlyBucket(granularity)) {
      const hours = telemetryHourBucketSizes[granularity];
      // As in the browser-zone path below, a skipped wall-clock boundary
      // normalizes forward; the vessel then resumes at the next aligned one.
      return new Date(zonedFromUtcVessel(Date.UTC(
        parts.year, parts.month - 1, parts.day, parts.hour - parts.hour % hours + hours,
      ), timeZone));
    }
    const days = granularity === 'day' ? 1 : Number(granularity.slice(0, -1));
    const offset = telemetryDayOrdinal(timeZoneDateString(date.getTime(), timeZone))
      - telemetryDayOrdinal(timeZoneDateString(origin.getTime(), timeZone));
    const originParts = timeZoneParts(origin.getTime(), timeZone);
    return new Date(zonedFromUtcVessel(Date.UTC(
      originParts.year, originParts.month - 1, originParts.day + (Math.floor(offset / days) + 1) * days,
    ), timeZone));
  }
  if (isTelemetryHourlyBucket(granularity)) {
    const hours = telemetryHourBucketSizes[granularity];
    // A skipped wall-clock boundary may normalize forward; resume at the next
    // aligned boundary rather than carrying that normalized hour/minute offset.
    next.setHours((Math.floor(next.getHours() / hours) + 1) * hours, 0, 0, 0);
  } else {
    const days = granularity === 'day' ? 1 : Number(granularity.slice(0, -1));
    const offset = telemetryDayOrdinal(calendarDate(date)) - telemetryDayOrdinal(calendarDate(origin));
    // Anchor every boundary so an entirely skipped civil date cannot shift
    // the following multi-day buckets.
    next.setFullYear(origin.getFullYear(), origin.getMonth(), origin.getDate() + (Math.floor(offset / days) + 1) * days);
    next.setHours(0, 0, 0, 0);
  }
  return next;
};

const framesForInterval = (
  interval: { start: number; end: number },
  granularity: DashboardGranularity,
  limit = Infinity,
  timeZone?: string,
): DashboardBucketFrame[] => {
  const keyForHour = createTelemetryBucket({
    bucket: granularity,
    timeZone: granularity === 'hour' ? 'UTC' : timeZone ?? browserTimeZone(),
    timezoneOffsetMinutes: 0,
    start: telemetryHourKey(interval.start),
  });
  const frames: DashboardBucketFrame[] = [];
  const origin = floorCalendarBucket(interval.start, granularity, timeZone);
  let date = origin;
  while (date.getTime() < interval.end) {
    const next = nextCalendarBucket(date, granularity, origin, timeZone);
    const start = Math.max(interval.start, Math.ceil(date.getTime() / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS);
    const end = Math.min(interval.end, Math.ceil(next.getTime() / TELEMETRY_HOUR_MS) * TELEMETRY_HOUR_MS);
    if (start < end) {
      frames.push({ date: new Date(start), key: keyForHour(telemetryHourKey(start)), start, end });
      if (frames.length > limit) break;
    }
    date = next;
  }
  return frames;
};

export const dashboardGranularity = (range: DashboardRange, nowMs: number, timeZone?: string): DashboardGranularity => {
  if (typeof range === 'string') return range === 'today' ? 'hour' : range === '7d' ? '4h' : 'day';
  const interval = dashboardInterval(range, nowMs, timeZone);
  for (const granularity of AUTO_GRANULARITIES) {
    if (framesForInterval(interval, granularity, AUTO_BUCKET_TARGET, timeZone).length <= AUTO_BUCKET_TARGET) return granularity;
  }
  const days = telemetryDayOrdinal(range.end) - telemetryDayOrdinal(range.start) + 1;
  return `${Math.ceil(days / AUTO_BUCKET_TARGET)}d`;
};

export const dashboardBucketFrames = (range: DashboardRange, nowMs: number, timeZone?: string): DashboardBucketFrame[] =>
  framesForInterval(dashboardInterval(range, nowMs, timeZone), dashboardGranularity(range, nowMs, timeZone), Infinity, timeZone);

export const dashboardRangeQuery = (range: DashboardRange, nowMs: number, timeZone?: string) => {
  const interval = dashboardInterval(range, nowMs, timeZone);
  const bucket = dashboardGranularity(range, nowMs, timeZone);
  const utcHours = bucket === 'hour';
  return {
    start: telemetryHourKey(interval.start),
    end: telemetryHourKey(interval.end),
    bucket,
    timezone: utcHours ? 'UTC' : timeZone ?? browserTimeZone(),
    timezone_offset_minutes: utcHours
      ? '0'
      : String(timeZone === undefined ? new Date(nowMs).getTimezoneOffset() : timeZoneOffsetMinutes(nowMs, timeZone)),
  };
};

export const dashboardBucketMapper = (range: DashboardRange, nowMs: number, timeZone?: string) => {
  const query = dashboardRangeQuery(range, nowMs, timeZone);
  return createTelemetryBucket({ bucket: query.bucket, start: query.start, timeZone: query.timezone, timezoneOffsetMinutes: Number(query.timezone_offset_minutes) });
};

export const parseDashboardRange = (search: URLSearchParams): DashboardRange => {
  if (search.get('r') === 'custom') {
    const range = { start: search.get('start') ?? '', end: search.get('end') ?? '' };
    validateCalendarRange(range);
    return range;
  }
  const range = search.get('r');
  return range === '7d' || range === '30d' ? range : 'today';
};

export const serializeDashboardRange = (search: URLSearchParams, range: DashboardRange): void => {
  if (typeof range === 'string') {
    if (range !== 'today') search.set('r', range);
  } else {
    validateCalendarRange(range);
    search.set('r', 'custom');
    search.set('start', range.start);
    search.set('end', range.end);
  }
};

export const chartTickValues = <T extends { date: Date }>(buckets: T[], desired = 7): T[] => {
  if (buckets.length <= 8) return buckets;
  const count = Math.min(desired, buckets.length);
  return Array.from({ length: count }, (_, index) => buckets[Math.round(index * (buckets.length - 1) / (count - 1))]!);
};

export const formatAxisDate = (date: Date, timeZone?: string): string => numericDateTime(date, timeZone);

export const formatBucketInterval = (frame: DashboardBucketFrame, timeZone?: string): string => {
  const start = new Date(frame.start);
  const end = new Date(frame.end);
  const sameDay = timeZone === undefined
    ? calendarDate(start) === calendarDate(end)
    : timeZoneDateString(frame.start, timeZone) === timeZoneDateString(frame.end, timeZone);
  return `${numericDateTime(start, timeZone)} - ${sameDay ? numericTime(end, timeZone) : numericDateTime(end, timeZone)}`;
};

export const formatCalloutTitle = (
  value: Date | number | string,
  labels: ReadonlyMap<number, string>,
  locale: string,
  timeZone?: string,
) => value instanceof Date
  ? labels.get(value.getTime()) ?? formatAxisDate(value, timeZone)
  : typeof value === 'number' ? value.toLocaleString(locale) : value;
