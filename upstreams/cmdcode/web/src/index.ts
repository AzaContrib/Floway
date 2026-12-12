import { cmdcodePlanLabel, readCmdcodeQuota, type CmdcodeRecord } from './account';
import cmdcodeIconUrl from './assets/cmdcode.svg?no-inline';
import { CmdcodeConfig } from './config-section';
import { EMPTY_CMDCODE_STATE } from '@floway-dev/upstream-cmdcode-shared';
import {
  defineUpstreamWebRegistration,
  meterDetail,
  shownPercent,
  trimApiKeyConfig,
  windowLengthLabel,
  withApiKeyField,
  type UpstreamSignal,
} from '@floway-dev/upstream-web';

export const cmdcodeWebRegistration = defineUpstreamWebRegistration<CmdcodeRecord>()({
  kind: 'cmdcode',
  defaultName: 'Command Code',
  displayName: 'Command Code',
  icon: { kind: 'svg', url: cmdcodeIconUrl, maskSize: '86% 86%' },
  supportsUsageRefresh: true,
  formatSummary: (record, t) => {
    const account = record.state?.account ?? null;
    return account?.name ?? account?.email ?? t('upstreamVendors.cmdcode.kind.label');
  },
  formatPlanLabel: cmdcodePlanLabel,
  buildSignals: (record, { locale, quotaDisplay, t, timeZone }): UpstreamSignal[] => {
    const reading = readCmdcodeQuota(record);
    if (reading.fetchedAt === null) return [];
    const signals: UpstreamSignal[] = reading.windows.map(window => {
      const label = windowLengthLabel(window.minutes, locale);
      return {
        key: window.key,
        percent: window.percent,
        value: shownPercent(t, window.percent, quotaDisplay),
        label,
        detail: meterDetail(t, label, window.percent, quotaDisplay, window.resetAt, reading.fetchedAt, locale, timeZone),
        ...(window.exceeded ? { blocked: true } : {}),
      };
    });
    if (reading.credits > 0) {
      signals.push({
        key: 'credits',
        percent: null,
        value: t('upstreamVendors.cmdcode.signals.credits', { balance: reading.credits }),
        label: null,
        detail: t('upstreamVendors.cmdcode.signals.creditsDetail'),
      });
    }
    return signals;
  },
  cloneForCopy: (source, base) => ({
    ...base,
    kind: 'cmdcode',
    config: { ...structuredClone(source.config), apiKey: '' },
    state: structuredClone(EMPTY_CMDCODE_STATE),
  }),
  validateForm: (values, mode, ctx) => {
    if (mode === 'create' && (values.config.apiKey ?? '').trim() === '') {
      ctx.addIssue({ code: 'custom', message: 'upstreamVendors.cmdcode.validation', path: ['config'] });
    }
  },
  prepareFormConfig: record => withApiKeyField(record.config),
  normalizeSubmitConfig: trimApiKeyConfig,
  ConfigSection: CmdcodeConfig,
});
