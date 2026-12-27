import {
  latestCredits,
  latestQuotaEntry,
  planLabel as chatgptPlanLabel,
  quotaEntries,
  type ChatGPTRecord,
} from './account';
import openaiIconUrl from './assets/openai.svg?no-inline';
import { normalizeAutoQuotaRefresh, validateAutoQuotaRefresh } from './auto-quota-refresh';
import { ChatGPTConfig } from './config-section';
import { normalizeReservationMap, validateReservationMap } from './reservations';
import { resolveUpstreamMetricDisplays } from '@floway-dev/upstream-chatgpt-shared';
import {
  blockedSignal,
  defineUpstreamWebRegistration,
  meterDetail,
  shortAccountId,
  shownPercent,
  windowLengthLabel,
  type UpstreamSignal,
} from '@floway-dev/upstream-web';

const CHATGPT_METRIC_LABEL_KEYS = [
  'monitoring.upstreams.series.credits',
  'monitoring.upstreams.series.namedRemaining',
  'monitoring.upstreams.series.namedUsage',
  'monitoring.upstreams.series.remaining',
  'monitoring.upstreams.series.usage',
] as const;

export const chatgptWebRegistration = defineUpstreamWebRegistration<ChatGPTRecord>()({
  kind: 'chatgpt',
  defaultName: 'ChatGPT',
  displayName: 'ChatGPT',
  icon: { kind: 'svg', url: openaiIconUrl, maskSize: '80% 80%' },
  isOAuth: true,
  editableOAuthConfigKeys: ['capacityReservations', 'autoQuotaRefresh'],
  supportsUsageRefresh: true,
  supportsExternalWebSearch: true,
  formatSummary: (record, t) => {
    const account = record.config.accounts[0];
    if (!account) return t('upstreamWeb.summary.noAccount');
    const identity = account.email
      ?? (account.chatgptAccountId === null ? null : shortAccountId(account.chatgptAccountId));
    return identity ?? chatgptPlanLabel(account) ?? t('upstreamWeb.summary.noAccount');
  },
  formatPlanLabel: record => {
    const account = record.config.accounts[0];
    return account ? chatgptPlanLabel(account) : null;
  },
  buildSignals: (record, { locale, now, quotaDisplay, t, timeZone }) => {
    const entry = latestQuotaEntry(quotaEntries(record.chatgpt_quota, now));
    const credits = latestCredits(record.chatgpt_quota);
    const signals: UpstreamSignal[] = entry === null ? [] : entry.windows.map(item => {
      // Codex states each window's length in minutes and nothing else names it,
      // so an unlabelled window falls back to the position it arrived in.
      const label = item.windowMinutes === null
        ? t(`upstreamVendors.chatgpt.signals.window.${item.key}`)
        : windowLengthLabel(item.windowMinutes, locale);
      return {
        key: item.key,
        percent: item.percent,
        value: shownPercent(t, item.percent, quotaDisplay),
        label,
        detail: meterDetail(t, label, item.percent, quotaDisplay, item.resetAt, entry.observedAt, locale, timeZone),
      };
    });

    // A balance of nothing says nothing here, whether the account reports it as a
    // zero or as having no credits at all -- and Codex's own status line drops any
    // balance at or below zero. The editor card keeps both, as it keeps a charge
    // of nothing.
    const balance = credits?.credits_has_credits === false ? 0 : credits?.credits_balance;
    if (balance !== undefined && Number.isFinite(balance) && balance > 0) {
      signals.push({
        key: 'credits',
        percent: null,
        value: t('upstreamVendors.chatgpt.signals.credits', { balance }),
        label: null,
        detail: t('upstreamVendors.chatgpt.signals.creditsDetail'),
      });
    }
    // The windows beside it can read low while it holds: a 429 names the limit
    // family that tripped, which is not always one of the two this row shows.
    // `quotaEntries` has already dropped a limit that has lifted.
    if (entry?.rateLimitedUntil == null) return signals;
    return signals.concat(blockedSignal(entry.rateLimitedUntil, t, locale, now, timeZone));
  },
  cloneForCopy: (source, base) => ({
    ...base,
    kind: 'chatgpt',
    config: {
      accounts: [],
      ...(source.config.capacityReservations === undefined
        ? {}
        : { capacityReservations: structuredClone(source.config.capacityReservations) }),
      ...(source.config.autoQuotaRefresh === undefined
        ? {}
        : { autoQuotaRefresh: structuredClone(source.config.autoQuotaRefresh) }),
    },
    state: { accounts: [] },
  }),
  prepareFormConfig: record => structuredClone(record.config),
  normalizeSubmitConfig: config => {
    let copy = structuredClone(config);
    if (config.capacityReservations !== undefined) {
      const reservations = normalizeReservationMap(config.capacityReservations);
      if (!reservations.ok) throw new TypeError('Invalid ChatGPT capacity reservations');
      copy = { ...copy, capacityReservations: reservations.value };
    }
    if (config.autoQuotaRefresh !== undefined) {
      const autoRefresh = normalizeAutoQuotaRefresh(config.autoQuotaRefresh);
      if (!autoRefresh.ok) throw new TypeError('Invalid ChatGPT auto quota refresh settings');
      copy = { ...copy, autoQuotaRefresh: autoRefresh.value };
    }
    return copy;
  },
  validateForm: (values, mode, ctx) => {
    if (mode === 'create' && values.config.accounts.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'upstreamWeb.editor.validation.credential', path: ['config'] });
    }
    if (!validateReservationMap(values.config.capacityReservations)) {
      ctx.addIssue({
        code: 'custom',
        message: 'upstreamVendors.chatgpt.editor.reservations.validation.invalid',
        path: ['config', 'capacityReservations'],
      });
    }
    if (!validateAutoQuotaRefresh(values.config.autoQuotaRefresh)) {
      ctx.addIssue({
        code: 'custom',
        message: 'upstreamVendors.chatgpt.editor.autoQuotaRefresh.validation.invalid',
        path: ['config', 'autoQuotaRefresh'],
      });
    }
  },
  resolveMetricDisplays: resolveUpstreamMetricDisplays,
  metricLabelKeys: CHATGPT_METRIC_LABEL_KEYS,
  ConfigSection: ChatGPTConfig,
});
