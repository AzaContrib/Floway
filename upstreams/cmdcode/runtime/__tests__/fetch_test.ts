import { describe, expect, it } from 'vitest';

import { CMDCODE_CLI_VERSION } from '../src/constants.ts';
import { cmdcodeHeaders, cmdcodeHttpHeaders } from '../src/fetch.ts';

describe('cmdcodeHeaders', () => {
  it('sends the CLI identity headers and the bearer key', () => {
    const headers = cmdcodeHeaders('cc_key');
    expect(headers.get('authorization')).toBe('Bearer cc_key');
    expect(headers.get('user-agent')).toBe('cli');
    expect(headers.get('x-command-code-version')).toBe(CMDCODE_CLI_VERSION);
  });

  it('sends the CLI version on the generation headers too', () => {
    const headers = cmdcodeHttpHeaders({ baseUrl: 'https://api.commandcode.ai', apiKey: 'cc_key', zdr: false, cliVersion: CMDCODE_CLI_VERSION }, 'session-1');
    expect(headers).toContainEqual(['x-command-code-version', CMDCODE_CLI_VERSION]);
  });

  it('sends a configured CLI version override on both header paths', () => {
    expect(cmdcodeHeaders('cc_key', { cliVersion: '9.9.9' }).get('x-command-code-version')).toBe('9.9.9');
    const headers = cmdcodeHttpHeaders({ baseUrl: 'https://api.commandcode.ai', apiKey: 'cc_key', zdr: false, cliVersion: '9.9.9' }, 'session-1');
    expect(headers).toContainEqual(['x-command-code-version', '9.9.9']);
  });

  it('adds X-Cmd-Zdr only when zero data retention is enabled', () => {
    expect(cmdcodeHeaders('cc_key').get('X-Cmd-Zdr')).toBeNull();
    expect(cmdcodeHeaders('cc_key', { zdr: true }).get('X-Cmd-Zdr')).toBe('1');
  });

  it('adds the generation-only session headers only with a session id', () => {
    expect(cmdcodeHeaders('cc_key').get('x-session-id')).toBeNull();
    const headers = cmdcodeHeaders('cc_key', { sessionId: 'session-1' });
    expect(headers.get('x-session-id')).toBe('session-1');
    expect(headers.get('x-project-slug')).not.toBeNull();
  });
});
