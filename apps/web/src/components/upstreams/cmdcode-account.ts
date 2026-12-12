// Command Code reports its allowance as three rolling windows plus a credit
// balance, parsed by the gateway from /v1/billing. The readout states each
// window the account's plan meters; a plan with no window contributes none.

import { windowLengthLabel } from './subscription-quota';
import type { UpstreamRecord } from '../../api/types';
import type { TFunction } from '../../i18n/translation';
import { dateTime } from '../../lib/format-time';

export type CmdcodeRecord = Extract<UpstreamRecord, { kind: 'cmdcode' }>;

export const planLabel = (record: CmdcodeRecord): string | null => record.state.account?.plan ?? null;

const WINDOWS = [
  { key: 'fiveHour', minutes: 300 },
  { key: 'daily', minutes: 1440 },
  { key: 'weekly', minutes: 10080 },
] as const;

export interface CmdcodeSignal {
  key: string;
  percent: number | null;
  value: string;
  label: string | null;
  detail: string;
  blocked?: boolean;
}

const percentText = (t: TFunction, used: number, quotaDisplay: 'used' | 'remaining'): string =>
  t('dashboard.upstreams.signals.percent', { percent: quotaDisplay === 'used' ? Math.round(used) : 100 - Math.round(used) });

export const quotaSignals = (
  record: CmdcodeRecord,
  t: TFunction,
  locale: string,
  quotaDisplay: 'used' | 'remaining',
  timeZone?: string,
): CmdcodeSignal[] => {
  const entry = record.state.quota;
  if (entry === null) return [];
  const snapshot = entry.data;
  const observed = dateTime(new Date(entry.fetchedAt).toISOString(), locale, timeZone);
  const signals: CmdcodeSignal[] = [];

  for (const definition of WINDOWS) {
    const window = snapshot[definition.key];
    if (window === null || window.cap <= 0) continue;
    const percent = 100 * window.used / window.cap;
    const label = windowLengthLabel(definition.minutes, locale);
    signals.push({
      key: definition.key,
      percent,
      value: percentText(t, percent, quotaDisplay),
      label,
      detail: [
        t(quotaDisplay === 'used' ? 'dashboard.upstreams.signals.used' : 'dashboard.upstreams.signals.remaining', {
          label,
          percent: quotaDisplay === 'used' ? Math.round(percent) : 100 - Math.round(percent),
        }),
        window.resetAt === null ? null : t('dashboard.upstreams.signals.resets', { time: dateTime(window.resetAt, locale, timeZone) }),
        t('dashboard.upstreams.signals.observed', { time: observed }),
      ].filter((part): part is string => part !== null).join('\n'),
      ...(window.exceeded ? { blocked: true } : {}),
    });
  }

  const credits = snapshot.purchasedCredits ?? 0;
  if (credits > 0) {
    signals.push({
      key: 'credits',
      percent: null,
      value: t('dashboard.upstreams.signals.credits', { balance: credits }),
      label: null,
      detail: t('dashboard.upstreams.signals.creditsDetail'),
    });
  }
  return signals;
};
