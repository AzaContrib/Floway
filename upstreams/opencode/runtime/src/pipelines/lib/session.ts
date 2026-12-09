import { opencodeSha256JsonHex } from '../../fetch.ts';
import { isRecord } from '@floway-dev/upstream';

const firstUserText = (body: { messages?: readonly { role?: string; content?: unknown }[] }): string => {
  for (const message of body.messages ?? []) {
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

// Conversation affinity: an explicit client session wins; otherwise a stable
// hash of the upstream, model and first user turn keeps multi-turn requests on
// one upstream session without coupling unrelated conversations.
export const sessionSeed = (upstreamId: string, model: string, body: { user?: string | null; messages?: readonly { role?: string; content?: unknown }[] }): string => {
  const user = typeof body.user === 'string' && body.user !== '' ? `user:${body.user}` : firstUserText(body);
  return `${upstreamId}:${model}:${user}:${opencodeSha256JsonHex(user, 'opencode-affinity:').slice(0, 12)}`;
};
