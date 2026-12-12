import { afterEach, expect, test, vi } from 'vitest';

import { dashboardChartBuckets, dashboardFixedBucketFrames, dashboardFixedRangeQuery, dashboardInterval, dashboardRangeIsCurrent } from '../../../src/components/telemetry/dashboard-time';
import { formatAxisDate } from '@floway-dev/web-charts';
import { calendarDate } from '@floway-dev/web-lib';

afterEach(() => vi.unstubAllEnvs());

test('fixed day grids retain the selected local date range across a clock change', () => {
  vi.stubEnv('TZ', 'America/New_York');
  const range = { start: '2026-03-01', end: '2026-03-30' };
  expect(dashboardFixedRangeQuery(range, 0)).toEqual({
    start: '2026-03-01T05',
    end: '2026-03-31T04',
    bucket: 'day',
  });
  const frames = dashboardFixedBucketFrames(range, 0);
  expect(frames).toHaveLength(30);
  expect(frames[8]!.key).toBe('2026-03-09T05');
  expect(calendarDate(frames[8]!.date)).toBe('2026-03-09');
  expect(frames.at(-1)!.end - frames.at(-1)!.start).toBe(23 * 3_600_000);
});

test('custom fixed aggregation adapts to inclusive calendar-day density and stays within 48 buckets', () => {
  vi.stubEnv('TZ', 'UTC');
  const range = (days: number) => ({ start: '2026-01-01', end: calendarDate(new Date(2026, 0, days)) });
  expect(dashboardFixedRangeQuery(range(1), 0).bucket).toBe('hour');
  expect(dashboardFixedRangeQuery(range(3), 0).bucket).toBe('2h');
  expect(dashboardFixedRangeQuery(range(7), 0).bucket).toBe('4h');
  expect(dashboardFixedRangeQuery(range(9), 0).bucket).toBe('6h');
  expect(dashboardFixedRangeQuery(range(14), 0).bucket).toBe('8h');
  expect(dashboardFixedRangeQuery(range(17), 0).bucket).toBe('12h');
  expect(dashboardFixedRangeQuery(range(30), 0).bucket).toBe('day');
  expect(dashboardFixedRangeQuery(range(49), 0).bucket).toBe('2d');
  expect(dashboardFixedRangeQuery(range(96), 0).bucket).toBe('2d');
  expect(dashboardFixedRangeQuery(range(97), 0).bucket).toBe('3d');
  expect(dashboardFixedRangeQuery(range(180), 0).bucket).toBe('4d');
  expect(dashboardFixedRangeQuery(range(365), 0).bucket).toBe('8d');
  for (const days of [1, 2, 3, 4, 5, 8, 9, 12, 13, 16, 17, 24, 25, 48, 49, 96, 97, 180, 365, 20_000]) {
    const r = range(days);
    const interval = dashboardInterval(r, 0);
    const frames = dashboardFixedBucketFrames(r, 0);
    expect(frames.length).toBeLessThanOrEqual(48);
    expect(frames[0]?.start).toBe(interval.start);
    expect(frames.at(-1)?.end).toBe(interval.end);
  }
});

test('a chosen fractional-offset zone clips the interval to its midnight', () => {
  const buckets = dashboardChartBuckets({ start: '2026-01-15', end: '2026-01-15' }, 0, 'Asia/Kathmandu');
  expect(buckets).toHaveLength(24);
  expect(buckets[0]!.start).toBe(Date.UTC(2026, 0, 14, 19));
  expect(buckets[0]!.label).toBe('01/15 00:45 - 01:45');
});

test('a chosen zone keeps DST day boundaries in that zone', () => {
  const frames = dashboardFixedBucketFrames({ start: '2026-03-01', end: '2026-03-30' }, 0, 'America/New_York');
  expect(frames).toHaveLength(30);
  expect(frames[7]!.start).toBe(Date.UTC(2026, 2, 8, 5));
  expect(frames[7]!.end).toBe(Date.UTC(2026, 2, 9, 5));
});

test('a chosen zone decides which civil date is today and how axes read', () => {
  const now = Date.UTC(2026, 0, 15, 2);
  const range = { start: '2026-01-15', end: '2026-01-15' };
  expect(dashboardRangeIsCurrent(range, now, 'Asia/Kathmandu')).toBe(true);
  expect(dashboardRangeIsCurrent(range, now, 'America/New_York')).toBe(false);
  expect(formatAxisDate(new Date(Date.UTC(2026, 0, 15, 12)), 'Asia/Singapore')).toBe('01/15 20:00');
});
