import { describe, expect, it } from 'vitest';

import { dateTime, formatDate, formatDateParts, numericDateTime, relativeTime, shortDate } from '../src/format-time';

const INSTANT_ISO = '2024-01-15T12:00:00.000Z';

describe('absolute timestamps in a chosen zone', () => {
  it('reads the same instant in the chosen zone, whatever the machine zone', () => {
    expect(dateTime(INSTANT_ISO, 'en', 'Asia/Singapore')).toContain('8:00:00 PM');
    expect(dateTime(INSTANT_ISO, 'en', 'America/New_York')).toContain('7:00:00 AM');
    expect(numericDateTime(new Date(INSTANT_ISO), 'Asia/Kathmandu')).toBe('01/15 17:45');
  });

  it('reads a Chinese date in the chosen zone, including a crossed midnight', () => {
    const earlyUtc = '2024-01-15T02:00:00.000Z';
    expect(shortDate(earlyUtc, 'zh-Hans', 'Asia/Singapore')).toBe('2024/01/15');
    expect(shortDate(earlyUtc, 'zh-Hans', 'America/New_York')).toBe('2024/01/14');
    expect(dateTime(earlyUtc, 'zh-Hans', 'America/New_York')).toBe('2024/01/14 21:00:00');
  });
});

const INSTANT_EPOCH = Date.parse('2024-01-15T12:00:00.000Z');

describe('relative timestamps', () => {
  const at = (deltaSeconds: number) => relativeTime(INSTANT_EPOCH + deltaSeconds * 1000, 'en', { now: INSTANT_EPOCH });

  it('promotes a unit only once the distance reaches it', () => {
    expect(at(0)).toBe('now');
    expect(at(-59)).toBe('59 seconds ago');
    expect(at(-60)).toBe('1 minute ago');
    expect(at(-3_599)).toBe('60 minutes ago');
    expect(at(-3_600)).toBe('1 hour ago');
    expect(at(-86_399)).toBe('24 hours ago');
    expect(at(-86_400)).toBe('yesterday');
  });

  it('gives up past thirty days in either direction', () => {
    expect(at(-2_591_999)).toBe('30 days ago');
    expect(at(-2_592_000)).toBeNull();
    expect(at(2_591_999)).toBe('in 30 days');
    expect(at(2_592_000)).toBeNull();
  });
});

const calendarDay = new Date(2026, 9, 10, 8, 30);

it('spaces Chinese range parts and preserves English date punctuation', () => {
  const formatter = new Intl.DateTimeFormat('zh-Hans', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const label = formatDateParts(formatter.formatRangeToParts(calendarDay, new Date(2026, 9, 10, 9, 30)));
  expect(label).not.toMatch(/\d[年月日]|[年月日]\d/);
  expect(label).toContain('08:30');
  expect(label).toContain('09:30');
  expect(formatDate(calendarDay, 'en', { year: 'numeric', month: 'short', day: 'numeric' })).toBe('Oct 10, 2026');
});
