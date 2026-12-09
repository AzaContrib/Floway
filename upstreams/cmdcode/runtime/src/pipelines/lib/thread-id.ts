import { sha256 } from '@noble/hashes/sha2.js';
import { v4 } from 'uuid';

import { jsonByteChunks } from '@floway-dev/protocols/common';
import { isRecord } from '@floway-dev/upstream';

const textEncoder = new TextEncoder();

const firstUserText = (payload: { messages: readonly { role: string; content: unknown }[] }): string => {
  for (const message of payload.messages) {
    if (message.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content;
    if (!Array.isArray(message.content)) continue;
    return message.content
      .map(part => isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '')
      .filter(Boolean)
      .join('\n');
  }
  return '';
};

// RFC 4122 UUID derived from a stable conversation prefix, so multi-turn turns
// of the same conversation reuse the upstream's cache affinity without
// colliding across unrelated conversations.
export const conversationThreadId = (
  upstreamId: string,
  payload: { model?: string; messages: readonly { role: string; content: unknown }[]; metadata?: { user_id?: string | null } },
): string => {
  const user = payload.metadata?.user_id;
  const seed = typeof user === 'string' && user !== ''
    ? `${upstreamId}:user:${user}`
    : `${upstreamId}:${payload.model ?? ''}:${firstUserText(payload)}`;
  const hash = sha256.create();
  hash.update(textEncoder.encode('cmdcode-session:'));
  for (const chunk of jsonByteChunks(seed)) hash.update(chunk);
  return v4({ random: hash.digest() });
};

export const platformName = (): string => {
  const candidate = (globalThis as { process?: { platform?: unknown } }).process?.platform;
  return typeof candidate === 'string' && candidate !== '' ? candidate : 'linux';
};
