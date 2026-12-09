// Anthropic Messages → Command Code `/v1/generate` request translation.
//
// Command Code's generation body is the CLI's own shape: a `config` block
// describing the (empty) working directory, plus `params` holding the model,
// the message list, the tool declarations, the system prompt and the sampling
// knobs. Each message is a role plus an array of typed parts (`text`, `image`,
// `reasoning`, `tool-call`, `tool-result`), and the whole exchange is
// always streamed.
//
// This is a field-for-field port of the reference gateway's conversion, minus
// the parts that only exist in an OpenAI-shaped source: Floway's inbound
// Anthropic Messages payload carries the same information (text/image blocks,
// tool_use/tool_result blocks, thinking blocks, a top-level system prompt).
//
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L779-L1030
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/types.go#L440-L500

import { CMDCODE_DEFAULT_MAX_TOKENS, CMDCODE_MAX_TOKENS } from './constants.ts';
import type { AnthropicMessagesPayload } from '@floway-dev/protocols/anthropic-messages';

export interface CmdcodeTool {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
}

export type CmdcodePart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'image'; image: string; mimeType: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
  | { type: 'tool-result'; toolCallId: string; toolName: string; output: { type: 'text'; value: string } };

export interface CmdcodeMessage {
  role: 'user' | 'assistant' | 'tool';
  content: CmdcodePart[];
}

export interface CmdcodeGenerateRequest {
  config: {
    workingDir: string;
    date: string;
    environment: string;
    structure: string[];
    isGitRepo: boolean;
    currentBranch: string;
    mainBranch: string;
    gitStatus: string;
    recentCommits: unknown[];
  };
  memory: null;
  taste: null;
  skills: null;
  permissionMode: string;
  threadId?: string;
  params: {
    model: string;
    messages: CmdcodeMessage[];
    tools: CmdcodeTool[];
    system?: string;
    max_tokens: number;
    stream: true;
    temperature?: number;
    reasoning_effort?: string;
  };
}

// What a malformed inbound request becomes: the upstream would answer it with a
// 4xx, so the provider answers locally with the same class instead of spending
// a round trip.
export class CmdcodeInvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CmdcodeInvalidRequestError';
  }
}

// `process.platform` names, which is what the CLI reports in
// config.environment.
export const cmdcodePlatform = (platform: string): string =>
  platform === 'win32' ? 'win32' : platform;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Effort values `/v1/generate` accepts. Floway's effort axis is wider
// (`minimal`, `none`), so the two client spellings of the lowest level map onto
// the upstream's own names.
// https://github.com/peach0x33a/cmdcode2api/blob/a93ee0d/internal/app/cc.go#L725-L745
const EFFORT_ALIASES: Record<string, string> = { none: 'off', minimal: 'low' };
const SUPPORTED_EFFORTS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

const normalizeReasoningEffort = (value: string | null | undefined): string | undefined => {
  if (value === null || value === undefined) return undefined;
  const effort = value.trim().toLowerCase();
  if (effort === '') return undefined;
  const mapped = EFFORT_ALIASES[effort] ?? effort;
  if (!SUPPORTED_EFFORTS.includes(mapped as typeof SUPPORTED_EFFORTS[number])) {
    throw new CmdcodeInvalidRequestError(`unsupported reasoning_effort ${JSON.stringify(value)} (use one of: off, low, medium, high, xhigh, max)`);
  }
  return mapped;
};

// The inbound payload states thinking as a config object; the upstream takes a
// single effort string. An explicit budget's presence is the enabled signal,
// and the payload's own effort (when the client sent one) wins.
const reasoningEffortOf = (payload: AnthropicMessagesPayload): string | undefined => {
  const thinking = payload.thinking;
  if (thinking !== undefined && thinking.type !== 'enabled' && thinking.type !== 'adaptive') return 'off';
  return normalizeReasoningEffort(payload.output_config?.effort);
};

const systemText = (system: AnthropicMessagesPayload['system']): string => {
  if (system === undefined) return '';
  if (typeof system === 'string') return system;
  return system.filter(block => block.type === 'text').map(block => block.text).join('\n');
};

// A base64 data URL is the only image form the Command Code payload accepts;
// it carries the bytes inline and names their media type.
const parseImageDataUrl = (url: string): { mimeType: string; data: string } => {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (match === null) throw new CmdcodeInvalidRequestError('image source must be a base64 data URL');
  return { mimeType: match[1]!, data: match[2]! };
};

const imagePart = (source: Record<string, unknown>): CmdcodePart => {
  if (source.type === 'base64' && typeof source.media_type === 'string' && typeof source.data === 'string') {
    return { type: 'image', image: `data:${source.media_type};base64,${source.data}`, mimeType: source.media_type };
  }
  if (source.type === 'url' && typeof source.url === 'string') {
    const { mimeType, data } = parseImageDataUrl(source.url);
    return { type: 'image', image: `data:${mimeType};base64,${data}`, mimeType };
  }
  throw new CmdcodeInvalidRequestError('image block requires a base64 source or a base64 data URL');
};

const toolInputObject = (input: unknown): Record<string, unknown> => {
  if (!isObject(input)) throw new CmdcodeInvalidRequestError('tool_use input must be a JSON object');
  return input;
};

const toolResultValue = (content: unknown): { value: string; images: CmdcodePart[] } => {
  if (typeof content === 'string') return { value: content, images: [] };
  if (!Array.isArray(content)) return { value: '', images: [] };
  const texts: string[] = [];
  const images: CmdcodePart[] = [];
  for (const block of content) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    else if (isObject(block) && block.type === 'image' && isObject(block.source)) images.push(imagePart(block.source));
  }
  if (images.length > 0) {
    // The upstream's tool-result part is text-only, so images are hoisted into
    // a following user message and the result says where they went.
    texts.push(...images.map((_, index) => `[image ${index + 1} attached below]`));
  }
  return { value: texts.join('\n'), images };
};

const contentParts = (role: string, content: unknown): { parts: CmdcodePart[]; toolResults: CmdcodePart[]; images: CmdcodePart[] } => {
  const parts: CmdcodePart[] = [];
  const toolResults: CmdcodePart[] = [];
  const images: CmdcodePart[] = [];
  if (typeof content === 'string') {
    if (content !== '') parts.push({ type: 'text', text: content });
    return { parts, toolResults, images };
  }
  if (!Array.isArray(content)) return { parts, toolResults, images };
  for (const block of content) {
    if (!isObject(block)) continue;
    switch (block.type) {
    case 'text':
      if (typeof block.text === 'string' && block.text !== '') parts.push({ type: 'text', text: block.text });
      break;
    case 'thinking':
      if (role === 'assistant' && typeof block.thinking === 'string' && block.thinking !== '') parts.push({ type: 'reasoning', text: block.thinking });
      break;
    case 'redacted_thinking':
      break;
    case 'image':
      if (isObject(block.source)) parts.push(imagePart(block.source));
      break;
    case 'tool_use':
      if (typeof block.id !== 'string' || block.id === '' || typeof block.name !== 'string' || block.name === '') {
        throw new CmdcodeInvalidRequestError('tool_use block requires a non-empty id and name');
      }
      parts.push({ type: 'tool-call', toolCallId: block.id, toolName: block.name, input: toolInputObject(block.input) });
      break;
    case 'tool_result': {
      if (typeof block.tool_use_id !== 'string' || block.tool_use_id === '') throw new CmdcodeInvalidRequestError('tool_result block requires tool_use_id');
      const { value, images: resultImages } = toolResultValue(block.content);
      // The upstream's tool turn is the AI SDK shape: a `tool` role carrying
      // `tool-result` parts. The tool name is filled from the matching call.
      toolResults.push({ type: 'tool-result', toolCallId: block.tool_use_id, toolName: '', output: { type: 'text', value } });
      images.push(...resultImages);
      break;
    }
    default:
      break;
    }
  }
  return { parts, toolResults, images };
};

const messagesToCmdcode = (messages: AnthropicMessagesPayload['messages']): CmdcodeMessage[] => {
  const out: CmdcodeMessage[] = [];
  const toolNames = new Map<string, string>();
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (isObject(block) && block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') toolNames.set(block.id, block.name);
      }
    }
    const { parts, toolResults, images } = contentParts(message.role, message.content);
    for (const result of toolResults) {
      if (result.type === 'tool-result' && result.toolName === '') result.toolName = toolNames.get(result.toolCallId) ?? '';
    }
    if (toolResults.some(result => result.type === 'tool-result' && result.toolName === '')) {
      throw new CmdcodeInvalidRequestError('tool_result has no matching tool_use to take its tool name from');
    }
    if (toolResults.length > 0) out.push({ role: 'tool', content: toolResults });
    if (parts.length > 0) out.push({ role: message.role === 'assistant' ? 'assistant' : 'user', content: parts });
    if (images.length > 0) out.push({ role: 'user', content: images });
  }
  return out;
};

const toolsToCmdcode = (tools: AnthropicMessagesPayload['tools']): CmdcodeTool[] => {
  if (tools === undefined) return [];
  return tools.flatMap(tool => 'input_schema' in tool && typeof tool.name === 'string'
    ? [{
        name: tool.name,
        ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
        // The upstream expects every tool to carry a schema; a no-argument tool
        // that omits one would otherwise invalidate the whole request.
        input_schema: (tool.input_schema as Record<string, unknown> | undefined) ?? { type: 'object', properties: {} },
      }]
    : []);
};

// Builds the wire body. `threadId` is the sticky conversation id derived by the
// caller; `date` and `environment` come from the host so the body does not read
// the clock itself.
export const anthropicMessagesToCmdcode = (input: {
  payload: AnthropicMessagesPayload;
  model: string;
  threadId: string;
  date: string;
  environment: string;
}): CmdcodeGenerateRequest => {
  const { payload } = input;
  const maxTokens = payload.max_tokens > 0
    ? Math.min(payload.max_tokens, CMDCODE_MAX_TOKENS)
    : CMDCODE_DEFAULT_MAX_TOKENS;
  if (payload.temperature !== undefined && !(payload.temperature >= 0 && payload.temperature <= 2)) {
    throw new CmdcodeInvalidRequestError(`temperature must be between 0 and 2, got ${payload.temperature}`);
  }
  const effort = reasoningEffortOf(payload);
  const system = systemText(payload.system);
  return {
    config: {
      workingDir: '/',
      date: input.date,
      environment: input.environment,
      structure: [],
      isGitRepo: false,
      currentBranch: '',
      mainBranch: '',
      gitStatus: '',
      recentCommits: [],
    },
    memory: null,
    taste: null,
    skills: null,
    permissionMode: 'standard',
    ...(input.threadId === '' ? {} : { threadId: input.threadId }),
    params: {
      model: input.model,
      messages: messagesToCmdcode(payload.messages),
      tools: toolsToCmdcode(payload.tools),
      ...(system === '' ? {} : { system }),
      max_tokens: maxTokens,
      stream: true,
      ...(payload.temperature === undefined ? {} : { temperature: payload.temperature }),
      ...(effort === undefined ? {} : { reasoning_effort: effort }),
    },
  };
};
