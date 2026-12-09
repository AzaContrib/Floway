import { describe, expect, it } from 'vitest';

import { opencodeHeaders, opencodeProjectId, opencodeSessionId } from '../src/fetch.ts';

describe('opencodeHeaders', () => {
  it('sends the v2 CLI fingerprint and bearer key', () => {
    const headers = opencodeHeaders('oc_sk_x', 'up_1:model:text');
    expect(headers.get('authorization')).toBe('Bearer oc_sk_x');
    expect(headers.get('user-agent')).toBe('opencode/latest/2.1.1/cli');
    expect(headers.get('x-opencode-client')).toBe('cli');
    expect(headers.get('x-session-affinity')).toBe(opencodeSessionId('up_1:model:text'));
    expect(headers.get('x-opencode-session')).toBe(opencodeSessionId('up_1:model:text'));
    expect(headers.get('x-session-id')).toBe(opencodeSessionId('up_1:model:text'));
    expect(headers.get('x-opencode-session-id')).toBe(opencodeSessionId('up_1:model:text'));
    expect(opencodeProjectId('up_1:model:text')).toMatch(/^[0-9a-f]{40}$/);
  });
});
