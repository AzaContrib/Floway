// Command Code `/v1/generate` SSE → Anthropic Messages stream events.
//
// The upstream emits typed JSON events rather than Chat Completions chunks:
// text and reasoning deltas, structured tool calls (with a complete input
// object), provisional tool-input telemetry, a `finish` event carrying the
// finish reason and usage, and error/abort terminals. The mapping keeps the
// reference gateway's rules:
//
// - only authoritative `tool-call` events become executable calls; the
//   `tool-input-*` family is provisional telemetry and is validated then
//   discarded (a truncated buffer never becomes a call);
// - a tool call is emitted on `finish`, in first-seen order, so a client sees
//   complete arguments in one block rather than a partial JSON delta stream;
// - an unknown finish reason or a malformed call fails the stream instead of
//   being dropped;
// - `providerExecuted` tool calls (server-side tools) carry no client input and
//   are skipped.
//
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/events.go#L49-L165
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/handler.go#L475-L490

import { createAnthropicMessagesUsage, type AnthropicMessagesStreamEventEx } from '@floway-dev/protocols/anthropic-messages';
import type { ProtocolFrame } from '@floway-dev/protocols/common';

interface CmdcodeStreamEvent {
  type: string;
  id?: string;
  messageId?: string;
  text?: string;
  delta?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  args?: unknown;
  arguments?: unknown;
  finishReason?: string;
  rawFinishReason?: string;
  usage?: CmdcodeUsage;
  totalUsage?: CmdcodeUsage;
  cacheWriteTokens?: number;
  providerExecuted?: boolean;
  error?: unknown;
}

interface CmdcodeUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
}

// One tool call collected from the stream, in the shape the Anthropic
// `tool_use` content block needs.
interface CollectedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asEvent = (value: unknown): CmdcodeStreamEvent => {
  if (!isRecord(value)) throw new Error('Command Code SSE event is not a JSON object');
  const hasString = (key: string) => value[key] === undefined || typeof value[key] === 'string';
  if (typeof value.type !== 'string') throw new Error('Command Code SSE event is missing its type');
  for (const key of ['id', 'messageId', 'text', 'delta', 'toolCallId', 'toolName', 'finishReason', 'rawFinishReason'] as const) {
    if (!hasString(key)) throw new Error(`Command Code SSE event ${value.type} has a non-string ${key}`);
  }
  return value as unknown as CmdcodeStreamEvent;
};

// A complete JSON object is the only executable tool input. Numbers keep their
// exact source form by validating the text without re-serializing it.
const validateToolInput = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === '') throw new Error('tool arguments must not be empty');
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (cause) {
    throw new Error('tool arguments must be one complete JSON object', { cause });
  }
  if (!isRecord(parsed)) throw new Error('tool arguments must be a JSON object');
  return trimmed;
};

const encodeToolInput = (input: unknown): string => {
  if (typeof input === 'string') return validateToolInput(input);
  if (input === undefined || input === null) throw new Error('tool arguments must be present and non-null');
  return validateToolInput(JSON.stringify(input));
};

const eventToolInput = (event: CmdcodeStreamEvent): { present: boolean; value: unknown } => {
  if (event.input !== undefined) return { present: true, value: event.input };
  if (event.args !== undefined) return { present: true, value: event.args };
  if (event.arguments !== undefined) return { present: true, value: event.arguments };
  return { present: false, value: undefined };
};

const eventToolCallId = (event: CmdcodeStreamEvent): string => event.toolCallId ?? event.id ?? '';

const normalizeFinishReason = (reason: string): 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' => {
  switch (reason.trim()) {
  case 'stop':
  case 'end':
  case 'end_turn':
  case 'pause_turn':
    return 'end_turn';
  case 'tool-calls':
  case 'tool_calls':
  case 'tool_use':
  case 'function_call':
    return 'tool_use';
  case 'max_tokens':
  case 'max_output_tokens':
  case 'length':
    return 'max_tokens';
  case 'content_filter':
  case 'content-filter':
  case 'refusal':
    return 'refusal';
  case '':
    throw new Error('finish event missing finish reason');
  default:
    throw new Error(`unsupported finish reason ${JSON.stringify(reason)}`);
  }
};

const textOf = (event: CmdcodeStreamEvent): string => event.text !== undefined && event.text !== '' ? event.text : event.delta ?? '';

interface NormalizedState {
  toolCalls: Map<string, CollectedToolCall>;
  toolInputBuffer: Map<string, string>;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  finished: boolean;
  cachedCacheWrite: number;
}

const setUsage = (state: NormalizedState, usage: CmdcodeUsage | undefined): void => {
  if (usage === undefined) return;
  if (typeof usage.inputTokens === 'number') state.usage.input = usage.inputTokens;
  if (typeof usage.outputTokens === 'number') state.usage.output = usage.outputTokens;
  if (typeof usage.inputTokenDetails?.cacheReadTokens === 'number') state.usage.cacheRead = usage.inputTokenDetails.cacheReadTokens;
  if (typeof usage.inputTokenDetails?.cacheWriteTokens === 'number') state.usage.cacheWrite = usage.inputTokenDetails.cacheWriteTokens;
};

// Renders one `message_start` carrying whatever usage is already known. The
// upstream reports usage only at the end, so both are finalized from the
// `message_delta` that closes the turn.
const messageStart = (model: string, usage: { input: number; output: number }): AnthropicMessagesStreamEventEx => ({
  type: 'message_start',
  message: {
    id: `msg_${crypto.randomUUID().replaceAll('-', '')}`,
    type: 'message',
    role: 'assistant',
    content: [],
    model,
    stop_reason: null,
    stop_sequence: null,
    stop_details: null,
    container: null,
    usage: createAnthropicMessagesUsage(usage.input, usage.output),
  },
});

const messageDelta = (
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal',
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number },
): AnthropicMessagesStreamEventEx => ({
  type: 'message_delta',
  delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null, container: null },
  usage: {
    input_tokens: usage.input,
    output_tokens: usage.output,
    cache_read_input_tokens: usage.cacheRead,
    cache_creation_input_tokens: usage.cacheWrite,
    output_tokens_details: null,
    server_tool_use: null,
  },
});

// The stream is a pull-based generator over the upstream SSE frames, with the
// Anthropic wire built up as each event arrives: a content block is opened on
// its first delta and closed before the next block or the terminal events.
// The upstream labels its response `text/event-stream`, but the body is
// newline-delimited JSON: one event per line, with no `data:` prefix. Older
// deployments used SSE frames, so a `data:` prefix is stripped when present and
// the SSE control fields are skipped.
const cmdcodeFrames = async function* (
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const cancelReader = async () => {
    try {
      await reader.cancel();
    } catch {
      // The peer may already have closed the stream.
    }
  };
  const takeLine = (line: string): string | null => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith(':')) return null;
    if (trimmed.startsWith('event:') || trimmed.startsWith('id:') || trimmed.startsWith('retry:')) return null;
    return trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
  };
  try {
    while (true) {
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
      if (signal?.aborted) return;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const data = takeLine(line);
        if (data !== null) yield data;
        newline = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    const data = takeLine(buffer);
    if (data !== null) yield data;
  } finally {
    await cancelReader();
  }
};

export const parseCmdcodeStream = async function* (
  body: ReadableStream<Uint8Array>,
  options: { signal?: AbortSignal; model: string },
): AsyncGenerator<ProtocolFrame<AnthropicMessagesStreamEventEx>> {
  const state: NormalizedState = {
    toolCalls: new Map(),
    toolInputBuffer: new Map(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    finished: false,
    cachedCacheWrite: 0,
  };
  let nextBlockIndex = 0;
  let openBlock: { index: number; kind: 'text' | 'thinking' } | null = null;
  let started = false;

  const closeOpenBlock = (): AnthropicMessagesStreamEventEx[] => {
    if (openBlock === null) return [];
    const event: AnthropicMessagesStreamEventEx = { type: 'content_block_stop', index: openBlock.index };
    openBlock = null;
    return [event];
  };

  const openNewBlock = (kind: 'text' | 'thinking'): AnthropicMessagesStreamEventEx[] => {
    const events = closeOpenBlock();
    const index = nextBlockIndex++;
    openBlock = { index, kind };
    events.push({
      type: 'content_block_start',
      index,
      content_block: kind === 'text'
        ? { type: 'text', text: '', citations: null }
        : { type: 'thinking', thinking: '', signature: '' },
    });
    return events;
  };

  const delta = (kind: 'text' | 'thinking', text: string): AnthropicMessagesStreamEventEx[] => {
    if (openBlock?.kind !== kind) {
      const events = openNewBlock(kind);
      events.push(kind === 'text'
        ? { type: 'content_block_delta', index: openBlock!.index, delta: { type: 'text_delta', text } }
        : { type: 'content_block_delta', index: openBlock!.index, delta: { type: 'thinking_delta', thinking: text } });
      return events;
    }
    return [kind === 'text'
      ? { type: 'content_block_delta', index: openBlock.index, delta: { type: 'text_delta', text } }
      : { type: 'content_block_delta', index: openBlock.index, delta: { type: 'thinking_delta', thinking: text } }];
  };

  const finishEvents = (reason: string): AnthropicMessagesStreamEventEx[] => {
    const stopReason = normalizeFinishReason(reason);
    const events = closeOpenBlock();
    for (const call of state.toolCalls.values()) {
      const index = nextBlockIndex++;
      events.push(
        { type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } },
        { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: call.argumentsJson } },
        { type: 'content_block_stop', index },
      );
    }
    state.finished = true;
    events.push(messageDelta(stopReason, state.usage), { type: 'message_stop' });
    return events;
  };

  for await (const raw of cmdcodeFrames(body, options.signal)) {
    const data = raw.trim();
    if (data === '') continue;
    if (data === '[DONE]') {
      if (!state.finished) throw new Error('Command Code stream sent [DONE] before a finish event');
      break;
    }
    const event = asEvent(JSON.parse(data));
    if (!started) {
      started = true;
      yield { type: 'event', event: messageStart(options.model, { input: 0, output: 0 }) };
    }
    switch (event.type) {
    case 'text-delta':
      for (const item of delta('text', textOf(event))) yield { type: 'event', event: item };
      break;
    case 'reasoning-delta':
      for (const item of delta('thinking', textOf(event))) yield { type: 'event', event: item };
      break;
    case 'text-end':
    case 'reasoning-end':
      for (const item of closeOpenBlock()) yield { type: 'event', event: item };
      break;
    case 'tool-call': {
      if (event.providerExecuted === true) break;
      const id = eventToolCallId(event);
      if (id === '') throw new Error('tool-call event missing tool call id');
      const input = eventToolInput(event);
      if (!input.present) throw new Error(`tool-call event ${JSON.stringify(id)} missing input`);
      if (event.toolName === undefined || event.toolName === '') throw new Error(`tool-call event ${JSON.stringify(id)} missing tool name`);
      const argumentsJson = encodeToolInput(input.value);
      if (!state.toolCalls.has(id)) state.toolCalls.set(id, { id, name: event.toolName, argumentsJson });
      break;
    }
    case 'tool-input-start':
      state.toolInputBuffer.set(eventToolCallId(event), '');
      break;
    case 'tool-input-delta': {
      const id = eventToolCallId(event);
      state.toolInputBuffer.set(id, (state.toolInputBuffer.get(id) ?? '') + (event.delta ?? ''));
      break;
    }
    case 'tool-input-end':
    case 'tool-input-available': {
      // Provisional telemetry only: validate, then drop.
      const buffered = state.toolInputBuffer.get(eventToolCallId(event));
      if (buffered !== undefined && buffered.trim() !== '') validateToolInput(buffered);
      state.toolInputBuffer.delete(eventToolCallId(event));
      break;
    }
    case 'tool-error':
      state.toolInputBuffer.delete(eventToolCallId(event));
      break;
    case 'finish-step':
      setUsage(state, event.usage);
      break;
    case 'finish': {
      if (state.finished) break;
      setUsage(state, event.totalUsage ?? event.usage);
      if (state.usage.cacheWrite === 0 && state.cachedCacheWrite > 0) state.usage.cacheWrite = state.cachedCacheWrite;
      state.toolInputBuffer.clear();
      for (const item of finishEvents(event.finishReason ?? event.rawFinishReason ?? '')) yield { type: 'event', event: item };
      break;
    }
    case 'cache-write-tokens':
      if (typeof event.cacheWriteTokens === 'number' && event.cacheWriteTokens > 0) state.cachedCacheWrite = event.cacheWriteTokens;
      break;
    case 'abort':
      throw new Error('Command Code stream aborted by upstream');
    case 'error':
      throw new Error(`Command Code stream error: ${JSON.stringify(event.error)}`);
    default:
      break;
    }
  }
  if (!state.finished) throw new Error('Command Code stream ended before a finish event');
};
