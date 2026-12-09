import { describe, expect, it } from 'vitest';

import { anthropicMessagesToCmdcode, CmdcodeInvalidRequestError } from '../src/request.ts';
import type { AnthropicMessagesPayload } from '@floway-dev/protocols/anthropic-messages';

const payload = (overrides: Partial<AnthropicMessagesPayload> = {}): AnthropicMessagesPayload => ({
  model: 'claude-sonnet-4',
  max_tokens: 100,
  messages: [{ role: 'user', content: 'Hello' }],
  ...overrides,
} as AnthropicMessagesPayload);

const convert = (overrides: Partial<AnthropicMessagesPayload> = {}) => anthropicMessagesToCmdcode({
  payload: payload(overrides),
  model: 'claude-sonnet-4',
  threadId: 'thread-1',
  date: '2026-01-01',
  environment: 'linux',
});

describe('anthropicMessagesToCmdcode', () => {
  it('translates text and carries the thread and system prompt', () => {
    const body = convert({ system: 'Be brief' });
    expect(body.threadId).toBe('thread-1');
    expect(body.params.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }]);
    expect(body.params.system).toBe('Be brief');
    expect(body.params.stream).toBe(true);
    expect(body.config).toMatchObject({ isGitRepo: false, currentBranch: '', mainBranch: '', gitStatus: '' });
  });

  it('maps the cliff effort aliases onto the upstream spellings', () => {
    expect(convert({ output_config: { effort: 'minimal' } } as never).params.reasoning_effort).toBe('low');
    expect(convert({ output_config: { effort: 'none' } } as never).params.reasoning_effort).toBe('off');
  });

  it('rejects an unknown effort instead of forwarding it', () => {
    expect(() => convert({ output_config: { effort: 'extreme' } } as never)).toThrow(CmdcodeInvalidRequestError);
  });

  it('turns a tool_result block into a tool-role message with the AI SDK part', () => {
    const body = convert({
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { q: 'x' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'result text' }] },
      ],
    } as never);
    expect(body.params.messages[1]).toEqual({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 'toolu_1', toolName: 'lookup', output: { type: 'text', value: 'result text' } }],
    });
  });

  it('turns a tool_use block into a tool-call part', () => {
    const body = convert({
      messages: [{
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { q: 'x' } }],
      }],
    } as never);
    expect(body.params.messages[0]!.content).toEqual([{ type: 'tool-call', toolCallId: 'toolu_1', toolName: 'lookup', input: { q: 'x' } }]);
  });
});
