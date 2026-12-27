import { describe, expect, test } from 'vitest';

import type { ChatGPTRecord } from '../src/account';
import {
  normalizeAutoQuotaRefresh,
  validateAutoQuotaRefresh,
} from '../src/auto-quota-refresh';
import { chatgptWebRegistration } from '../src/index';

describe('autoQuotaRefresh helpers', () => {
  test('validates shapes', () => {
    expect(validateAutoQuotaRefresh(undefined)).toBe(true);
    expect(validateAutoQuotaRefresh({ enabled: false })).toBe(true);
    expect(validateAutoQuotaRefresh({ enabled: true, model: 'gpt-6-luna' })).toBe(true);
    expect(validateAutoQuotaRefresh(null)).toBe(false);
    expect(validateAutoQuotaRefresh({})).toBe(false);
    expect(validateAutoQuotaRefresh({ enabled: 'true' })).toBe(false);
    expect(validateAutoQuotaRefresh({ enabled: true, model: 123 })).toBe(false);
    expect(validateAutoQuotaRefresh({ enabled: true, extra: true })).toBe(false);
  });

  test('normalizes blank model to omitted', () => {
    expect(normalizeAutoQuotaRefresh({ enabled: true, model: '   ' })).toEqual({ ok: true, value: { enabled: true } });
    expect(normalizeAutoQuotaRefresh({ enabled: true, model: ' gpt-6-luna ' })).toEqual({ ok: true, value: { enabled: true, model: 'gpt-6-luna' } });
    expect(normalizeAutoQuotaRefresh({ enabled: 'nope' })).toEqual({ ok: false });
  });
});

describe('chatgptWebRegistration autoQuotaRefresh wiring', () => {
  test('exposes autoQuotaRefresh as an editable OAuth config key', () => {
    expect(chatgptWebRegistration.editableOAuthConfigKeys).toContain('autoQuotaRefresh');
  });

  test('normalizes autoQuotaRefresh on submit', () => {
    const normalized = chatgptWebRegistration.normalizeSubmitConfig!({
      accounts: [{ email: 'a@b.com', chatgptAccountId: 'acc', chatgptUserId: null, planType: 'plus' }],
      autoQuotaRefresh: { enabled: true, model: '  gpt-6-luna  ' },
    });
    expect(normalized.autoQuotaRefresh).toEqual({ enabled: true, model: 'gpt-6-luna' });
  });

  test('preserves autoQuotaRefresh on cloneForCopy', () => {
    const base = {
      id: '',
      kind: 'chatgpt' as const,
      name: 'copy',
      enabled: true,
      usage_refresh_interval_minutes: 5,
      sort_order: 0,
      created_at: '',
      updated_at: '',
      option_overrides: {},
      model_filter_mode: 'blacklist' as const,
      disabled_public_model_ids: [],
      enabled_public_model_ids: [],
      proxy_fallback_list: [],
      model_prefix: null,
      hue: 210,
      modelsCache: { fetchedAt: null, lastError: null, modelCount: null },
      option_defaults: {} as ChatGPTRecord['option_defaults'],
      config: { accounts: [] },
      state: { accounts: [] },
    };
    const cloned = chatgptWebRegistration.cloneForCopy!({
      ...base,
      config: {
        accounts: [{ email: 'a@b.com', chatgptAccountId: 'acc', chatgptUserId: null, planType: 'plus' }],
        autoQuotaRefresh: { enabled: true, model: 'gpt-6-luna' },
      },
    }, base);
    expect(cloned.config.autoQuotaRefresh).toEqual({ enabled: true, model: 'gpt-6-luna' });
  });
});
