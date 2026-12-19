import {
  experientialLabsCreditWindowPercent,
  experientialLabsKeyLimitPercent,
  experientialLabsMoney,
  experientialLabsPlanLabel,
  experientialLabsUsage,
  type ExperientialLabsRecord,
} from './account';
import experientialLabsIconUrl from './assets/experiential-labs.svg?no-inline';
import { ExperientialLabsConfig } from './config-section';
import { resolveUpstreamMetricDisplays } from '@floway-dev/upstream-experiential-labs-shared';
import {
  defineUpstreamWebRegistration,
  detailText,
  meterDetail,
  shownPercent,
  trimApiKeyConfig,
  withApiKeyField,
  type UpstreamSignal,
} from '@floway-dev/upstream-web';
import { dateTime } from '@floway-dev/web-lib';

const EXPERIENTIAL_LABS_METRIC_LABEL_KEYS = [
  'monitoring.upstreams.series.remaining',
  'monitoring.upstreams.series.usage',
] as const;

export const experientialLabsWebRegistration = defineUpstreamWebRegistration<ExperientialLabsRecord>()({
  kind: 'experiential-labs',
  defaultName: 'Experiential Labs',
  displayName: 'Experiential Labs',
  icon: { kind: 'svg', url: experientialLabsIconUrl, maskSize: '85% 85%' },
  supportsUsageRefresh: true,
  upstreamIdField: { visible: false },
  formatSummary: (record, t) =>
    experientialLabsUsage(record)?.key.label ?? t('upstreamVendors.experiential-labs.kind.label'),
  formatPlanLabel: experientialLabsPlanLabel,
  buildSignals: (record, { locale, quotaDisplay, t, timeZone }): UpstreamSignal[] => {
    const usage = experientialLabsUsage(record);
    const observation = record.state?.usageProbe?.observation ?? null;
    if (usage === null || observation === null) return [];
    const { credits, key } = usage;
    const signals: UpstreamSignal[] = [];
    if (credits.dailyAllowance !== null && credits.dailyAllowance.limitCredits > 0) {
      const allowance = credits.dailyAllowance;
      const percent = experientialLabsCreditWindowPercent(allowance);
      const label = t('upstreamVendors.experiential-labs.signals.dailyAllowance');
      signals.push({
        key: 'daily',
        percent,
        value: shownPercent(t, percent, quotaDisplay),
        label,
        detail: meterDetail(t, label, percent, quotaDisplay, allowance.resetsAt, observation.fetchedAt, locale, timeZone),
      });
    }
    if (key.limitUsd !== null && key.limitRemainingUsd !== null && key.limitUsd > 0) {
      const percent = experientialLabsKeyLimitPercent(key);
      const label = t('upstreamVendors.experiential-labs.signals.keyLimit');
      signals.push({
        key: 'key',
        percent,
        value: shownPercent(t, percent, quotaDisplay),
        label,
        detail: detailText([
          t('upstreamVendors.experiential-labs.signals.keyLimitDetail', {
            remaining: experientialLabsMoney(key.limitRemainingUsd, locale),
            limit: experientialLabsMoney(key.limitUsd, locale),
          }),
          key.limitReset === null
            ? null
            : t('upstreamVendors.experiential-labs.signals.limitReset', { period: key.limitReset }),
          t('upstreamWeb.signals.observed', { time: dateTime(observation.fetchedAt, locale, timeZone) }),
        ]),
      });
    }
    signals.push({
      key: 'balance',
      percent: null,
      value: experientialLabsMoney(credits.balanceUsd, locale),
      label: t('upstreamVendors.experiential-labs.signals.balance'),
      detail: t('upstreamVendors.experiential-labs.signals.balanceDetail', {
        total: experientialLabsMoney(credits.totalCreditsUsd, locale),
        used: experientialLabsMoney(credits.totalUsageUsd, locale),
      }),
    });
    return signals;
  },
  cloneForCopy: (source, base) => ({
    ...base,
    kind: 'experiential-labs',
    config: { ...structuredClone(source.config), apiKey: '' },
    state: null,
  }),
  validateForm: (values, mode, ctx) => {
    if (mode === 'create' && (values.config.apiKey ?? '').trim() === '') {
      ctx.addIssue({ code: 'custom', message: 'upstreamVendors.experiential-labs.validation', path: ['config'] });
    }
  },
  prepareFormConfig: record => withApiKeyField(record.config),
  normalizeSubmitConfig: trimApiKeyConfig,
  resolveMetricDisplays: resolveUpstreamMetricDisplays,
  metricLabelKeys: EXPERIENTIAL_LABS_METRIC_LABEL_KEYS,
  ConfigSection: ExperientialLabsConfig,
});
