import { describe, expect, it } from 'vitest';

import { parseCmdcodeUpstreamConfig } from '../src/config.ts';

describe('parseCmdcodeUpstreamConfig', () => {
  it('trims a valid base URL and API key', () => {
    expect(parseCmdcodeUpstreamConfig({ baseUrl: ' https://api.commandcode.ai ', apiKey: ' key ' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key' });
  });

  it('rejects a non-HTTP base URL', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'ftp://example.com', apiKey: 'k' })).toThrow(/http/);
  });

  it('rejects an empty API key', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'https://api.commandcode.ai', apiKey: '   ' })).toThrow(/apiKey/);
  });
});
