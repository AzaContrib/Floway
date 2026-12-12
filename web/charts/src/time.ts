import { numericDateTime } from '@floway-dev/web-lib';

export const chartTickValues = <T extends { date: Date }>(buckets: T[], desired = 7): T[] => {
  if (buckets.length <= 8) return buckets;
  const count = Math.min(desired, buckets.length);
  return Array.from({ length: count }, (_, index) => buckets[Math.round(index * (buckets.length - 1) / (count - 1))]!);
};

export const formatAxisDate = (date: Date, timeZone?: string): string => numericDateTime(date, timeZone);

export const formatCalloutTitle = (
  value: Date | number | string,
  labels: ReadonlyMap<number, string>,
  locale: string,
  timeZone?: string,
) => value instanceof Date
  ? labels.get(value.getTime()) ?? formatAxisDate(value, timeZone)
  : typeof value === 'number' ? value.toLocaleString(locale) : value;
