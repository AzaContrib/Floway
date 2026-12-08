import { describe, expect, it } from 'vitest';

import { parseCmdcodeStream } from '../src/stream.ts';
import type { AnthropicMessagesStreamEventEx } from '@floway-dev/protocols/anthropic-messages';

const streamOf = (events: unknown[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    const encoder = new TextEncoder();
    for (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  },
});

const collect = async (events: unknown[]): Promise<AnthropicMessagesStreamEventEx[]> => {
  const out: AnthropicMessagesStreamEventEx[] = [];
  for await (const frame of parseCmdcodeStream(streamOf(events), { model: 'claude-sonnet-4' })) {
    if (frame.type === 'event') out.push(frame.event);
  }
  return out;
};

describe('parseCmdcodeStream', () => {
  it('maps text deltas and finish into Anthropic events', async () => {
    const events = await collect([
      { type: 'text-delta', text: 'Hi' },
      { type: 'finish', finishReason: 'stop', usage: { inputTokens: 3, outputTokens: 2 } },
    ]);
    expect(events[0]).toMatchObject({ type: 'message_start' });
    expect(events.some(event => event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text === 'Hi')).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'message_stop' });
    expect(events.at(-2)).toMatchObject({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
  });

  it('emits a completed tool call on finish', async () => {
    const events = await collect([
      { type: 'tool-call', toolCallId: 't1', toolName: 'lookup', input: { q: 'x' } },
      { type: 'finish', finishReason: 'tool-calls' },
    ]);
    const start = events.find(event => event.type === 'content_block_start' && event.content_block.type === 'tool_use');
    expect(start).toMatchObject({ content_block: { id: 't1', name: 'lookup' } });
    expect(events.some(event => event.type === 'content_block_delta' && event.delta.type === 'input_json_delta' && event.delta.partial_json === '{"q":"x"}')).toBe(true);
  });

  it('rejects a stream that ends before finish', async () => {
    await expect(collect([{ type: 'text-delta', text: 'Hi' }])).rejects.toThrow(/before a finish event/);
  });
});
