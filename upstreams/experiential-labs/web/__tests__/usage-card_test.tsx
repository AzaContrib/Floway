import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { experientialLabsWebEn } from '../src/locales/en';
import { ExperientialLabsUsageCard } from '../src/usage-card';
import { credits, experientialLabsRecord, key } from './fixture';
import { createUpstreamWebTestTranslator } from '@floway-dev/upstream-web/testing';
import { renderInApp } from '@floway-dev/web-winui/testing';

const t = createUpstreamWebTestTranslator({
  upstreamVendors: { 'experiential-labs': experientialLabsWebEn },
});

let usageResponse: unknown;

beforeEach(() => {
  usageResponse = null;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path !== '/api/upstreams/experiential-labs/usage') throw new Error(`Unexpected request to ${path}`);
    return Response.json(usageResponse);
  }));
});

afterEach(() => { vi.unstubAllGlobals(); });

test('renders credit balance, allowances, key cap and period spend', async () => {
  const record = experientialLabsRecord();
  renderInApp(<ExperientialLabsUsageCard record={record} probeRecord={{ ...record }} />);
  expect(screen.getByText('test')).toBeTruthy();
  expect(screen.getByText('Pro')).toBeTruthy();
  expect(screen.getByText(experientialLabsWebEn.editor.usage.balance)).toBeTruthy();
  expect(screen.getByText('$29.75')).toBeTruthy();
  expect(screen.getByText('$31.00 granted · $1.25 used')).toBeTruthy();
  expect(screen.getByText(experientialLabsWebEn.editor.usage.dailyAllowance)).toBeTruthy();
  expect(screen.getByText(experientialLabsWebEn.editor.usage.billingCycle)).toBeTruthy();
  expect(screen.getByText(experientialLabsWebEn.editor.usage.keyLimit)).toBeTruthy();
  expect(screen.getByText('$7.50 left of $10.00')).toBeTruthy();
  expect(screen.getByText('Key spend: $0.10 today · $0.30 this week · $0.50 this month')).toBeTruthy();
  expect(screen.getAllByRole('progressbar')).toHaveLength(3);

  usageResponse = {
    observation: {
      fetchedAt: 2000,
      data: {
        credits: { ...credits, data: { ...credits.data, total_credits: 50, total_usage: 2 } },
        key: { ...key, data: { ...key.data, limit_remaining: 5 } },
      },
    },
  };
  fireEvent.click(screen.getByRole('button', { name: experientialLabsWebEn.editor.usage.refresh }));
  expect(await screen.findByText('$48.00')).toBeTruthy();
  expect(screen.getByText('$5.00 left of $10.00')).toBeTruthy();
});

test('shows the no-cap note when the presented key has no spend limit', () => {
  const record = experientialLabsRecord({
    credits,
    key: { data: { ...key.data, limit: null, limit_remaining: null, limit_reset: null } },
  });
  renderInApp(<ExperientialLabsUsageCard record={record} probeRecord={{ ...record }} />);
  expect(screen.getByText(experientialLabsWebEn.editor.usage.noKeyLimit)).toBeTruthy();
  expect(screen.getAllByRole('progressbar')).toHaveLength(2);
  expect(screen.queryByText(t('upstreamVendors.experiential-labs.editor.usage.keyLimit'))).toBeNull();
});
