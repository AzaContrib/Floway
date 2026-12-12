import { readOpencodeQuota, type OpencodeRecord } from './account';
import opencodeIconUrl from './assets/opencode.svg?no-inline';
import { OpencodeConfig } from './config-section';
import { EMPTY_OPENCODE_STATE } from '@floway-dev/upstream-opencode-shared';
import {
  defineUpstreamWebRegistration,
  meterDetail,
  shownPercent,
  trimApiKeyConfig,
  withApiKeyField,
  type UpstreamSignal,
} from '@floway-dev/upstream-web';

export const opencodeWebRegistration = defineUpstreamWebRegistration<OpencodeRecord>()({
  kind: 'opencode',
  defaultName: 'OpenCode',
  displayName: 'OpenCode',
  icon: { kind: 'svg', url: opencodeIconUrl, maskSize: '85% 85%' },
  supportsUsageRefresh: true,
  formatSummary: (_record, t) => t('upstreamVendors.opencode.kind.label'),
  buildSignals: (record, { locale, quotaDisplay, t, timeZone }): UpstreamSignal[] => {
    const reading = readOpencodeQuota(record);
    if (reading.fetchedAt === null) return [];
    return reading.windows.map(window => {
      const label = t(`upstreamVendors.opencode.editor.window.${window.key}`);
      return {
        key: window.key,
        percent: window.percent,
        value: shownPercent(t, window.percent, quotaDisplay),
        label,
        detail: meterDetail(t, label, window.percent, quotaDisplay, window.resetsAt, reading.fetchedAt, locale, timeZone),
        ...(window.rateLimited ? { blocked: true } : {}),
      };
    });
  },
  cloneForCopy: (source, base) => ({
    ...base,
    kind: 'opencode',
    config: { ...structuredClone(source.config), apiKey: '' },
    state: structuredClone(EMPTY_OPENCODE_STATE),
  }),
  validateForm: (values, mode, ctx) => {
    if (mode === 'create' && (values.config.apiKey ?? '').trim() === '') {
      ctx.addIssue({ code: 'custom', message: 'upstreamVendors.opencode.validation', path: ['config'] });
    }
  },
  prepareFormConfig: record => withApiKeyField(record.config),
  normalizeSubmitConfig: trimApiKeyConfig,
  ConfigSection: OpencodeConfig,
});
