import type { InferResponseType } from 'hono/client';
import { useCallback, useState } from 'react';

import {
  experientialLabsCreditWindowPercent,
  experientialLabsKeyLimitPercent,
  experientialLabsMoney,
  type ExperientialLabsRecord,
} from './account';
import { useTranslation } from './translation';
import type { ExperientialLabsControlPlaneRoutes } from '@floway-dev/upstream-experiential-labs-control-plane';
import { readExperientialLabsAccountUsage } from '@floway-dev/upstream-experiential-labs-shared';
import { createUpstreamApiClient, QuotaProgressRow, UpstreamKindIcon, useQuotaDisplay } from '@floway-dev/upstream-web';
import { useLocale } from '@floway-dev/web-i18n';
import { callApi, dateTime } from '@floway-dev/web-lib';
import { OutcomeMessageBar, ResourceListActions, SECTION_STACK_CLASS, SectionHeader, StatusBadge, useRefresh } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Text } = fluentComponents;

const experientialLabsApi = createUpstreamApiClient<ExperientialLabsControlPlaneRoutes>('experiential-labs');
type ExperientialLabsUsageRefresh = InferResponseType<typeof experientialLabsApi.usage.$post, 200>;

export function ExperientialLabsUsageCard({ probeRecord, readOnly = false, record }: {
  probeRecord: Record<string, unknown>;
  readOnly?: boolean | undefined;
  record: ExperientialLabsRecord;
}) {
  const { t } = useTranslation();
  const quotaDisplay = useQuotaDisplay();
  const locale = useLocale();
  const [refreshed, setRefreshed] = useState<ExperientialLabsUsageRefresh | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stored = record.state?.usageProbe ?? null;
  const observation = refreshed?.observation ?? stored?.observation ?? null;
  const usage = observation === null ? null : readExperientialLabsAccountUsage(observation.data);
  const credits = usage?.credits ?? null;
  const key = usage?.key ?? null;
  const backgroundError = refreshed === null ? stored?.error ?? null : null;
  const accountName = key?.label ?? t('upstreamVendors.experiential-labs.editor.usage.account');
  const planLabel = credits?.planTier == null
    ? null
    : credits.planTier.charAt(0).toUpperCase() + credits.planTier.slice(1);
  const dailyAllowance = credits?.dailyAllowance ?? null;
  const billingAllowance = credits?.billingCycleAllowance ?? null;
  const keyUsagePeriods = key !== null
    && key.usageDailyUsd !== null
    && key.usageWeeklyUsd !== null
    && key.usageMonthlyUsd !== null
    ? t('upstreamVendors.experiential-labs.editor.usage.keyUsagePeriods', {
        daily: experientialLabsMoney(key.usageDailyUsd, locale),
        weekly: experientialLabsMoney(key.usageWeeklyUsd, locale),
        monthly: experientialLabsMoney(key.usageMonthlyUsd, locale),
      })
    : null;

  const { refresh: load, refreshing: loading } = useRefresh(useCallback(async (signal: AbortSignal) => {
    setError(null);
    const { data, error: failure } = await callApi(
      () => experientialLabsApi.usage.$post({ json: { record: probeRecord as never } }, { init: { signal } }),
    );
    if (signal.aborted) return;
    if (failure) {
      setError(failure.message);
      return;
    }
    setRefreshed(data);
  }, [probeRecord]));

  return <section className={SECTION_STACK_CLASS}>
    <div className="flex items-center gap-3 min-w-0">
      <UpstreamKindIcon kind="experiential-labs" className="h-8 w-8 shrink-0" />
      <Text block className="min-w-0 flex-1" weight="semibold" truncate wrap={false}>{accountName}</Text>
      {planLabel !== null && <StatusBadge tone="accent">{planLabel}</StatusBadge>}
    </div>
    <SectionHeader level={3} title={t('upstreamVendors.experiential-labs.editor.usage.title')} actions={!readOnly &&
      <ResourceListActions
        appearance="subtle"
        onRefresh={() => void load()}
        refreshLabel={t(`upstreamVendors.experiential-labs.editor.usage.${observation ? 'refresh' : 'load'}`)}
        refreshing={loading}
      />
    } />
    {credits !== null && <>
      <div className="flex items-baseline justify-between gap-3">
        <Text>{t('upstreamVendors.experiential-labs.editor.usage.balance')}</Text>
        <Text className="tabular-nums">{experientialLabsMoney(credits.balanceUsd, locale)}</Text>
      </div>
      <Text size={200} className="text-fui-fg3 tabular-nums">
        {t('upstreamVendors.experiential-labs.editor.usage.creditTotals', {
          total: experientialLabsMoney(credits.totalCreditsUsd, locale),
          used: experientialLabsMoney(credits.totalUsageUsd, locale),
        })}
      </Text>
    </>}
    {dailyAllowance !== null && <QuotaProgressRow
      label={t('upstreamVendors.experiential-labs.editor.usage.dailyAllowance')}
      percent={experientialLabsCreditWindowPercent(dailyAllowance)}
      quotaDisplay={quotaDisplay}
      footer={<Text size={200} className="text-fui-fg3 tabular-nums">
        {t('upstreamVendors.experiential-labs.editor.usage.allowanceFooter', {
          remaining: dailyAllowance.remainingCredits,
          limit: dailyAllowance.limitCredits,
          time: dateTime(dailyAllowance.resetsAt, locale),
        })}
      </Text>}
    />}
    {billingAllowance !== null && <QuotaProgressRow
      label={t('upstreamVendors.experiential-labs.editor.usage.billingCycle')}
      percent={experientialLabsCreditWindowPercent(billingAllowance)}
      quotaDisplay={quotaDisplay}
      footer={<Text size={200} className="text-fui-fg3 tabular-nums">
        {t('upstreamVendors.experiential-labs.editor.usage.allowanceFooter', {
          remaining: billingAllowance.remainingCredits,
          limit: billingAllowance.limitCredits,
          time: dateTime(billingAllowance.resetsAt, locale),
        })}
      </Text>}
    />}
    {key !== null && (key.limitUsd !== null && key.limitRemainingUsd !== null && key.limitUsd > 0
      ? <QuotaProgressRow
          label={t('upstreamVendors.experiential-labs.editor.usage.keyLimit')}
          percent={experientialLabsKeyLimitPercent(key)}
          quotaDisplay={quotaDisplay}
          footer={<Text size={200} className="text-fui-fg3 tabular-nums">
            {t('upstreamVendors.experiential-labs.editor.usage.keyLimitFooter', {
              remaining: experientialLabsMoney(key.limitRemainingUsd, locale),
              limit: experientialLabsMoney(key.limitUsd, locale),
            })}
          </Text>}
        />
      : <Text size={200} className="text-fui-fg3">{t('upstreamVendors.experiential-labs.editor.usage.noKeyLimit')}</Text>)}
    {key?.limitReset != null && <Text size={200} className="text-fui-fg3">
      {t('upstreamVendors.experiential-labs.editor.usage.keyLimitReset', { period: key.limitReset })}
    </Text>}
    {keyUsagePeriods !== null && <Text size={200} className="text-fui-fg3 tabular-nums">{keyUsagePeriods}</Text>}
    {observation !== null && <Text size={200} align="end" className="text-fui-fg3">
      {t('upstreamVendors.experiential-labs.editor.usage.updated', { time: dateTime(observation.fetchedAt, locale) })}
    </Text>}
    {observation === null && !loading && <Text size={200} className="text-fui-fg3">
      {t('upstreamVendors.experiential-labs.editor.usage.empty')}
    </Text>}
    {backgroundError !== null && <OutcomeMessageBar intent="warning">
      {t('upstreamVendors.experiential-labs.editor.usage.backgroundFailed', { message: backgroundError })}
    </OutcomeMessageBar>}
    {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}
  </section>;
}
