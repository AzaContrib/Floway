import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

import { chatgptWebRegistration } from '../src';
import type { ChatGPTRecord } from '../src/account';
import { chatgptWebEn } from '../src/locales/en';
import type { ChatGPTQuotaSnapshotMap } from '@floway-dev/upstream-chatgpt-control-plane';
import type { UpstreamEditorValues } from '@floway-dev/upstream-web';
import { upstreamWebEn } from '@floway-dev/upstream-web/locales/en';
import { createUpstreamWebTestRecord, createUpstreamWebTestTranslator } from '@floway-dev/upstream-web/testing';
import { settle } from '@floway-dev/web-lib/testing';
import { renderInApp } from '@floway-dev/web-winui/testing';

const OBSERVED = '2026-07-28T11:00:00.000Z';
const account = { email: 'a@example.com', chatgptAccountId: 'acct_1', chatgptUserId: 'user_1', planType: 'plus' };

const t = createUpstreamWebTestTranslator({
  upstreamWeb: upstreamWebEn,
  upstreamVendors: { chatgpt: chatgptWebEn },
});
const r = chatgptWebEn.editor.reservations;
const reserveLabel = (window: 'primary' | 'secondary', limit: string) =>
  t(`upstreamVendors.chatgpt.editor.reservations.${window}For`, { limit });

const record = ({
  accounts = [account],
  capacityReservations,
  id = '',
  quota,
}: {
  accounts?: ChatGPTRecord['config']['accounts'];
  capacityReservations?: ChatGPTRecord['config']['capacityReservations'];
  id?: string;
  quota?: ChatGPTQuotaSnapshotMap;
} = {}): ChatGPTRecord => createUpstreamWebTestRecord<ChatGPTRecord>(id, {
  kind: 'chatgpt',
  config: {
    accounts,
    ...(capacityReservations === undefined ? {} : { capacityReservations }),
  },
  state: { accounts: [{ chatgptAccountId: account.chatgptAccountId, state: 'active', state_updated_at: OBSERVED }] },
  ...(quota === undefined ? {} : { chatgpt_quota: quota }),
});

type FormValues = UpstreamEditorValues<ChatGPTRecord['config'], ChatGPTRecord['state']>;

const formValues = (upstream: ChatGPTRecord): FormValues => ({
  name: upstream.name,
  enabled: upstream.enabled,
  usageRefreshIntervalMinutes: upstream.usage_refresh_interval_minutes,
  hue: upstream.hue,
  proxyFallbackList: structuredClone(upstream.proxy_fallback_list),
  modelPrefix: null,
  modelFilterMode: upstream.model_filter_mode,
  disabledPublicModelIds: [],
  enabledPublicModelIds: [],
  optionOverrides: structuredClone(upstream.option_overrides),
  config: chatgptWebRegistration.prepareFormConfig(upstream),
  state: structuredClone(upstream.state),
  manualModels: [],
});

function Harness({
  applyPersistedPatch = false,
  onPatch = vi.fn(),
  readOnly = false,
  upstream,
}: {
  applyPersistedPatch?: boolean;
  onPatch?: (patch: { config?: unknown; state?: unknown }, persisted?: boolean) => void;
  readOnly?: boolean;
  upstream: ChatGPTRecord;
}) {
  const form = useForm<FormValues>({ defaultValues: formValues(upstream) });
  const [saved, setSaved] = useState<ChatGPTRecord['config'] | null>(null);
  const ConfigSection = chatgptWebRegistration.ConfigSection;
  const handlePatch = (patch: { config?: unknown; state?: unknown }, persisted?: boolean) => {
    onPatch(patch, persisted);
    if (!applyPersistedPatch || persisted !== true) return;
    if (patch.config !== undefined) form.setValue('config', patch.config as FormValues['config'], { shouldDirty: false });
    if (patch.state !== undefined) form.setValue('state', patch.state as FormValues['state'], { shouldDirty: false });
    const patched: ChatGPTRecord = {
      ...upstream,
      ...(patch.config !== undefined ? { config: patch.config as ChatGPTRecord['config'] } : {}),
      ...(patch.state !== undefined ? { state: patch.state as ChatGPTRecord['state'] } : {}),
    };
    form.reset(formValues(patched), { keepDirtyValues: true, keepErrors: true, keepValues: true });
  };
  return <FormProvider {...form}>
    <ConfigSection
      buildPreviewRecord={values => ({
        ...upstream,
        kind: 'chatgpt',
        name: values.name.trim(),
        enabled: values.enabled,
        config: chatgptWebRegistration.normalizeSubmitConfig?.(values.config as ChatGPTRecord['config']) ?? values.config,
        state: values.state,
      })}
      isPersisted={upstream.id !== ''}
      onPatch={handlePatch}
      readOnly={readOnly}
      record={upstream}
    />
    <button onClick={() => setSaved(chatgptWebRegistration.normalizeSubmitConfig?.(form.getValues('config')) ?? null)} type="button">
      Save probe
    </button>
    <output data-testid="saved-config">{JSON.stringify(saved)}</output>
  </FormProvider>;
}

const savedConfig = () => JSON.parse(screen.getByTestId('saved-config').textContent ?? 'null') as ChatGPTRecord['config'];
const inputValue = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe('ChatGPT capacity reservations editor', () => {
  it('offers observed and configured limits and falls back to codex without readings', () => {
    const observed = record({
      capacityReservations: { spark: { primary: 10 } },
      quota: {
        premium: { observed_at: OBSERVED, primary_used_percent: 20, primary_window_minutes: 300 },
        unknown: { observed_at: OBSERVED, primary_used_percent: 15 },
      },
    });
    const view = renderInApp(<Harness upstream={observed} />);
    expect(inputValue(reserveLabel('primary', 'premium'))).toBe('');
    expect(inputValue(reserveLabel('primary', 'spark'))).toBe('10');
    expect(screen.queryByLabelText(reserveLabel('primary', 'unknown'))).toBeNull();

    view.unmount();
    renderInApp(<Harness upstream={record()} />);
    expect(inputValue(reserveLabel('primary', 'codex'))).toBe('');
    expect(inputValue(reserveLabel('secondary', 'codex'))).toBe('');
  });

  it('edits, saves, and reloads literal limit IDs including dots and brackets', () => {
    const upstream = record({ capacityReservations: { premium: { primary: 10, secondary: 20 } } });
    const view = renderInApp(<Harness upstream={upstream} />);
    fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'premium')), { target: { value: '42' } });
    fireEvent.change(screen.getByLabelText(reserveLabel('secondary', 'premium')), { target: { value: '0' } });

    fireEvent.change(screen.getByLabelText(r.addLabel), { target: { value: 'team.pro[1]' } });
    fireEvent.click(screen.getByRole('button', { name: r.add }));
    fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'team.pro[1]')), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save probe' }));
    const saved = savedConfig();
    expect(saved.capacityReservations).toEqual({
      premium: { primary: 42 },
      'team.pro[1]': { primary: 5 },
    });

    view.unmount();
    renderInApp(<Harness upstream={{ ...upstream, config: saved }} />);
    expect(inputValue(reserveLabel('primary', 'premium'))).toBe('42');
    expect(inputValue(reserveLabel('secondary', 'premium'))).toBe('');
    expect(inputValue(reserveLabel('primary', 'team.pro[1]'))).toBe('5');
  });

  it('treats zeros and removal as off and clears the map when nothing remains', () => {
    const upstream = record({ capacityReservations: { premium: { primary: 10, secondary: 20 } } });
    renderInApp(<Harness upstream={upstream} />);
    fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'premium')), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(reserveLabel('secondary', 'premium')), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save probe' }));
    expect(savedConfig().capacityReservations).toEqual({});

    fireEvent.change(screen.getByLabelText(r.addLabel), { target: { value: 'custom' } });
    fireEvent.click(screen.getByRole('button', { name: r.add }));
    fireEvent.click(screen.getByRole('button', { name: t('upstreamVendors.chatgpt.editor.reservations.remove', { limit: 'custom' }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Save probe' }));
    expect(savedConfig().capacityReservations).toEqual({});
  });

  it('flags invalid percentages and rejects them in form validation', async () => {
    renderInApp(<Harness upstream={record()} />);
    fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'codex')), { target: { value: '101' } });
    expect(await screen.findByText(r.invalidPercent)).toBeTruthy();

    const issues: string[] = [];
    chatgptWebRegistration.validateForm?.(
      { ...formValues(record()), config: { accounts: [account], capacityReservations: { codex: { primary: '101' as never } } } },
      'edit',
      { addIssue: (issue: { message: string }) => { issues.push(issue.message); } } as never,
    );
    expect(issues).toContain('upstreamVendors.chatgpt.editor.reservations.validation.invalid');
    expect(() => chatgptWebRegistration.normalizeSubmitConfig({ accounts: [account], capacityReservations: { premium: { primary: 101 } } })).toThrow(/Invalid ChatGPT capacity reservations/);
  });

  it('shows configured reservations read-only without editing controls', () => {
    renderInApp(<Harness readOnly upstream={record({
      capacityReservations: { premium: { primary: 15, secondary: 70 } },
      quota: { premium: { observed_at: OBSERVED, primary_used_percent: 20 } },
    })} />);
    const primary = screen.getByLabelText(reserveLabel('primary', 'premium')) as HTMLInputElement;
    expect(primary.value).toBe('15');
    expect(primary.readOnly).toBe(true);
    expect((screen.getByLabelText(reserveLabel('secondary', 'premium')) as HTMLInputElement).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: r.add })).toBeNull();
    expect(screen.queryByRole('button', { name: t('upstreamVendors.chatgpt.editor.reservations.remove', { limit: 'premium' }) })).toBeNull();
    expect(screen.getByText(r.help.blockAll)).toBeTruthy();
  });

  it('keeps draft reservation edits in an unpersisted OAuth import patch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), 'http://localhost');
      if (pathname === '/api/upstreams/chatgpt/import/preview') {
        return Response.json({
          candidates: [{
            sourceIndex: 0, name: null, email: null, chatgptAccountId: 'acct_1', chatgptUserId: 'user_1',
            planType: 'plus', renewable: false, expiresAt: null, issues: [],
          }],
        });
      }
      if (pathname === '/api/upstreams/chatgpt/import/exchange') {
        return Response.json({
          patch: {
            config: { accounts: [account] },
            state: { accounts: [{ chatgptAccountId: 'acct_1', state: 'active', state_updated_at: OBSERVED }] },
          },
        });
      }
      throw new Error(`Unexpected request to ${pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const upstream = record({
        accounts: [],
        capacityReservations: { premium: { primary: 15 } },
      });
      const onPatch = vi.fn();
      renderInApp(<Harness onPatch={onPatch} upstream={upstream} />);
      fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'premium')), { target: { value: '25' } });
      fireEvent.change(screen.getByRole('textbox', { name: upstreamWebEn.editor.oauth.credentialJson }), {
        target: { value: JSON.stringify({ accounts: [{ platform: 'openai', type: 'oauth', credentials: { access_token: 'token' } }] }) },
      });
      fireEvent.click(screen.getByRole('button', { name: chatgptWebEn.editor.import.preview }));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: upstreamWebEn.editor.oauth.import }));
      await settle();

      expect(onPatch).toHaveBeenCalledTimes(1);
      const [patch, persisted] = onPatch.mock.calls[0]!;
      expect(persisted).toBe(false);
      expect(patch.config).toMatchObject({ accounts: [account], capacityReservations: { premium: { primary: '25' } } });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps unsaved reservation edits as a dirty draft across a persisted OAuth import patch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), 'http://localhost');
      if (pathname === '/api/upstreams/chatgpt/import/preview') {
        return Response.json({
          candidates: [{
            sourceIndex: 0, name: null, email: null, chatgptAccountId: 'acct_1', chatgptUserId: 'user_1',
            planType: 'plus', renewable: false, expiresAt: null, issues: [],
          }],
        });
      }
      if (pathname === '/api/upstreams/chatgpt/import/exchange') {
        return Response.json({
          patch: {
            config: { accounts: [account], capacityReservations: { premium: { primary: 15 } } },
            state: { accounts: [{ chatgptAccountId: 'acct_1', state: 'active', state_updated_at: OBSERVED }] },
          },
        });
      }
      if (pathname === '/api/upstreams/chatgpt/reset-credits') {
        return Response.json({ reset_credits: { available_count: 0, credits: [] } });
      }
      throw new Error(`Unexpected request to ${pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const upstream = record({
        capacityReservations: { premium: { primary: 15 } },
        id: 'up_chatgpt',
      });
      renderInApp(<Harness applyPersistedPatch onPatch={vi.fn()} upstream={upstream} />);
      fireEvent.change(screen.getByLabelText(reserveLabel('primary', 'premium')), { target: { value: '25' } });
      fireEvent.click(screen.getByRole('button', { name: upstreamWebEn.editor.oauth.reimport }));
      fireEvent.change(screen.getByRole('textbox', { name: upstreamWebEn.editor.oauth.credentialJson }), {
        target: { value: JSON.stringify({ accounts: [{ platform: 'openai', type: 'oauth', credentials: { access_token: 'token' } }] }) },
      });
      fireEvent.click(screen.getByRole('button', { name: chatgptWebEn.editor.import.preview }));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: upstreamWebEn.editor.oauth.reimport }));
      await settle();

      expect(inputValue(reserveLabel('primary', 'premium'))).toBe('25');
      fireEvent.click(screen.getByRole('button', { name: 'Save probe' }));
      expect(savedConfig().capacityReservations).toEqual({ premium: { primary: 25 } });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
