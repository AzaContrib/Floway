import { describe, expect, it } from 'vitest';

import { parseOpencodeUpstreamConfig } from '../src/config.ts';

describe('parseOpencodeUpstreamConfig', () => {
  it('trims a valid base URL and key', () => {
    expect(parseOpencodeUpstreamConfig({ baseUrl: ' https://opencode.ai/zen/go ', apiKey: ' oc_sk_x ' }))
      .toEqual({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'oc_sk_x' });
  });

  it('defaults a blank base URL to the Go origin', () => {
    expect(parseOpencodeUpstreamConfig({ apiKey: 'oc_sk_x' }))
      .toEqual({ baseUrl: 'https://opencode.ai/zen/go', apiKey: 'oc_sk_x' });
  });

  it('rejects a non-HTTP base URL or an empty key', () => {
    expect(() => parseOpencodeUpstreamConfig({ baseUrl: 'ftp://example.com', apiKey: 'k' })).toThrow(/http/);
    expect(() => parseOpencodeUpstreamConfig({ apiKey: '   ' })).toThrow(/apiKey/);
  });
});
