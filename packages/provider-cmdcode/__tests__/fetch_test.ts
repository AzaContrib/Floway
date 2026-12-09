import { describe, expect, it } from 'vitest';

import { cmdcodeHeaders } from '../src/fetch.ts';

describe('cmdcodeHeaders', () => {
  it('sends the CLI identity headers and the bearer key', () => {
    const headers = cmdcodeHeaders('cc_key');
    expect(headers.get('authorization')).toBe('Bearer cc_key');
    expect(headers.get('user-agent')).toBe('cli');
    expect(headers.get('x-command-code-version')).not.toBeNull();
  });

  it('adds X-Cmd-Zdr only when zero data retention is enabled', () => {
    expect(cmdcodeHeaders('cc_key').get('X-Cmd-Zdr')).toBeNull();
    expect(cmdcodeHeaders('cc_key', undefined, true).get('X-Cmd-Zdr')).toBe('1');
  });

  it('adds the generation-only session headers only with a session id', () => {
    expect(cmdcodeHeaders('cc_key').get('x-session-id')).toBeNull();
    const headers = cmdcodeHeaders('cc_key', 'session-1');
    expect(headers.get('x-session-id')).toBe('session-1');
    expect(headers.get('x-project-slug')).not.toBeNull();
  });
});
