// OpenCode Go reports subscription-wide quota as three windows on /v1/usage.
// The readout states each one; the status is the upstream's own gate, so a
// rate-limited window is a block rather than an inference from its percentage.

import type { UpstreamRecord } from '../../api/types';
import type { TFunction } from '../../i18n/translation';
import { dateTime } from '../../lib/format-time';

export type OpencodeRecord = Extract<UpstreamRecord, { kind: 'opencode' }>;

const WINDOWS = [
  { key: 'rolling', label: 'dashboard.upstreamEditor.opencode.window.rolling' },
  { key: 'weekly', label: 'dashboard.upstreamEditor.opencode.window.weekly' },
  { key: 'monthly', label: 'dashboard.upstreamEditor.opencode.window.monthly' },
] as const;

export interface OpencodeSignal {
  key: string;
  percent: number | null;
  value: string;
  label: string | null;
  detail: string;
  blocked?: boolean;
}

export const quotaSignals = (
  record: OpencodeRecord,
  t: TFunction,
  locale: string,
  quotaDisplay: 'used' | 'remaining',
  timeZone?: string,
): OpencodeSignal[] => {
  const entry = record.state.quota;
  if (entry === null) return [];
  const observed = dateTime(new Date(entry.fetchedAt).toISOString(), locale, timeZone);
  return WINDOWS.map(definition => {
    const window = entry.data[definition.key];
    const label = t(definition.label);
    return {
      key: definition.key,
      percent: window.usedPercent,
      value: t('dashboard.upstreams.signals.percent', {
        percent: quotaDisplay === 'used' ? Math.round(window.usedPercent) : Math.round(window.remainingPercent),
      }),
      label,
      detail: [
        t(quotaDisplay === 'used' ? 'dashboard.upstreams.signals.used' : 'dashboard.upstreams.signals.remaining', {
          label,
          percent: quotaDisplay === 'used' ? Math.round(window.usedPercent) : Math.round(window.remainingPercent),
        }),
        t('dashboard.upstreams.signals.resets', { time: dateTime(window.resetsAt, locale, timeZone) }),
        t('dashboard.upstreams.signals.observed', { time: observed }),
      ].join('\n'),
      ...(window.status === 'rate-limited' ? { blocked: true } : {}),
    };
  });
};
