import { describe, expect, it } from 'vitest';

import { parseCmdcodeUpstreamConfig } from '../src/config.ts';
import { CMDCODE_CLI_VERSION } from '../src/constants.ts';

describe('parseCmdcodeUpstreamConfig', () => {
  it('trims a valid base URL and API key', () => {
    expect(parseCmdcodeUpstreamConfig({ baseUrl: ' https://api.commandcode.ai ', apiKey: ' key ' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false, cliVersion: CMDCODE_CLI_VERSION });
  });

  it('keeps a trimmed CLI version override and defaults a blank one', () => {
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key', cliVersion: ' 1.97.0 ' }).cliVersion).toBe('1.97.0');
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key', cliVersion: '   ' }).cliVersion).toBe(CMDCODE_CLI_VERSION);
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key' }).cliVersion).toBe(CMDCODE_CLI_VERSION);
  });

  it('rejects a CLI version with internal whitespace or a non-string value', () => {
    expect(() => parseCmdcodeUpstreamConfig({ apiKey: 'k', cliVersion: '1.97.0 beta' })).toThrow(/cliVersion/);
    expect(() => parseCmdcodeUpstreamConfig({ apiKey: 'k', cliVersion: 197 })).toThrow(/cliVersion/);
  });

  it('reads ZDR as a boolean and defaults it off for older records', () => {
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key', zdr: true }).zdr).toBe(true);
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key' }).zdr).toBe(false);
  });

  it('defaults a blank base URL to the Command Code origin', () => {
    expect(parseCmdcodeUpstreamConfig({ baseUrl: '   ', apiKey: 'key' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false, cliVersion: CMDCODE_CLI_VERSION });
    expect(parseCmdcodeUpstreamConfig({ apiKey: 'key' }))
      .toEqual({ baseUrl: 'https://api.commandcode.ai', apiKey: 'key', zdr: false, cliVersion: CMDCODE_CLI_VERSION });
  });

  it('rejects a non-HTTP base URL', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'ftp://example.com', apiKey: 'k' })).toThrow(/http/);
  });

  it('rejects an empty API key', () => {
    expect(() => parseCmdcodeUpstreamConfig({ baseUrl: 'https://api.commandcode.ai', apiKey: '   ' })).toThrow(/apiKey/);
  });
});
