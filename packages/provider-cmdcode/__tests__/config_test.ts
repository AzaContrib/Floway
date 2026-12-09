import { describe, expect, it } from 'vitest';

import { parseCmdcodeUpstreamConfig } from '../src/config.ts';

describe('parseCmdcodeUpstreamConfig', () => {
  it('trims a valid base URL and API key', () => {
    expect(parseCmdcodeUpstreamConfig({ baseUrl: ' https://api.commandcode.ai ', apiKey: ' key ' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false });
  });

  it('reads ZDR as a boolean and defaults it off for older records', () => {
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key', zdr: true }).zdr).toBe(true);
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key' }).zdr).toBe(false);
  });

  it('defaults a blank base URL to the Command Code origin', () => {
    expect(parseCmdcodeUpstreamConfig({ baseUrl: '   ', apiKey: 'key' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false });
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false });
  });

  it('rejects a non-HTTP base URL', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'ftp://example.com', apiKey: 'k' })).toThrow(/http/);
  });

  it('rejects an empty API key', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'https://api.commandcode.ai', apiKey: '   ' })).toThrow(/apiKey/);
  });
});
