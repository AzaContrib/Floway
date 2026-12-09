import { parseCmdcodeStream } from '../../stream.ts';
import { err, ok } from '@floway-dev/pipeline';
import type { DecodeProtocolStreamFn, HttpTransportFailure } from '@floway-dev/upstream';

// Adapts the pipeline SSE frame stream onto the fork parser's byte-stream
// input: each SSE data payload becomes one line, which is the framing
// `cmdcodeFrames` already understands. Parser throws (malformed events,
// abort/error terminals, premature EOF) become parse stream errors;
// transport frame failures stay transport errors.
export const decodeCmdcodeAnthropicMessagesStream: DecodeProtocolStreamFn<'anthropicMessages'> = ({ req }) => async function* (frames, signal) {
  const model = req.model.upstreamModelId;
  let transportError: HttpTransportFailure | null = null;
  const iterator = frames[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const item = await iterator.next();
      if (item.done) {
        controller.close();
        return;
      }
      if (!item.value.ok) {
        transportError = item.value.error;
        controller.error(item.value.error);
        return;
      }
      controller.enqueue(encoder.encode(`${item.value.value.data}\n`));
    },
    async cancel() {
      await iterator.return?.();
    },
  });

  try {
    for await (const frame of parseCmdcodeStream(body, { signal, model })) {
      if (frame.type !== 'event') break;
      yield ok(frame.event);
    }
  } catch (error) {
    if (transportError !== null) {
      yield err({ kind: 'transport', error: transportError });
      return;
    }
    if (signal.aborted) {
      yield err(signal.reason === undefined ? { kind: 'aborted' } : { kind: 'aborted', reason: signal.reason });
      return;
    }
    yield err({
      kind: 'parse',
      message: error instanceof Error ? error.message : String(error),
      cause: error,
    });
  }
};
