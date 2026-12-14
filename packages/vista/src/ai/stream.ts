import type { StreamChunk, TokenUsage, ToolCall } from './types';

export class AgentStream implements AsyncIterable<StreamChunk> {
  private source: AsyncIterable<StreamChunk>;

  constructor(source: AsyncIterable<StreamChunk>) {
    this.source = source;
  }

  [Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
    return this.source[Symbol.asyncIterator]();
  }

  /**
   * Converts the stream into a Server-Sent Events (SSE) Response.
   * Format is compatible with UI clients and standard EventSource.
   */
  toDataStreamResponse(init?: ResponseInit): Response {
    const encoder = new TextEncoder();
    const source = this.source;
    const iterator = source[Symbol.asyncIterator]();
    let isDone = false;

    const stream = new ReadableStream({
      async pull(controller) {
        if (isDone) return;
        try {
          const { value, done } = await iterator.next();
          if (done) {
            isDone = true;
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
            return;
          }
          const line = `data: ${JSON.stringify(value)}\n\n`;
          controller.enqueue(encoder.encode(line));
        } catch (error: any) {
          isDone = true;
          const errChunk: StreamChunk = {
            type: 'error',
            error: error?.message || 'Stream processing error',
          };
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(errChunk)}\n\n`));
          } catch {}
          controller.close();
        }
      },
      async cancel(reason) {
        isDone = true;
        if (typeof iterator.return === 'function') {
          try {
            await iterator.return();
          } catch {}
        }
      },
    });

    const headers = new Headers(init?.headers);
    headers.set('Content-Type', 'text/event-stream; charset=utf-8');
    headers.set('Cache-Control', 'no-cache, no-transform');
    headers.set('Connection', 'keep-alive');

    return new Response(stream, {
      ...init,
      status: init?.status ?? 200,
      headers,
    });
  }

  /**
   * Converts the stream into a simple text-only Response stream.
   */
  toTextStreamResponse(init?: ResponseInit): Response {
    const encoder = new TextEncoder();
    const source = this.source;
    const iterator = source[Symbol.asyncIterator]();
    let isDone = false;

    const stream = new ReadableStream({
      async pull(controller) {
        if (isDone) return;
        try {
          while (true) {
            const { value, done } = await iterator.next();
            if (done) {
              isDone = true;
              controller.close();
              return;
            }
            if (value.type === 'text-delta' && value.textDelta) {
              controller.enqueue(encoder.encode(value.textDelta));
              return;
            }
          }
        } catch (error) {
          isDone = true;
          controller.error(error);
        }
      },
      async cancel(reason) {
        isDone = true;
        if (typeof iterator.return === 'function') {
          try {
            await iterator.return();
          } catch {}
        }
      },
    });

    const headers = new Headers(init?.headers);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'text/plain; charset=utf-8');
    }
    headers.set('Cache-Control', 'no-cache');

    return new Response(stream, {
      ...init,
      status: init?.status ?? 200,
      headers,
    });
  }

  /**
   * Collects all text and events from the stream into a single result.
   */
  async collect(): Promise<{ text: string; toolCalls: ToolCall[]; usage?: TokenUsage }> {
    let text = '';
    const toolCalls: ToolCall[] = [];
    let usage: TokenUsage | undefined;

    for await (const chunk of this.source) {
      if (chunk.type === 'text-delta' && chunk.textDelta) {
        text += chunk.textDelta;
      } else if (chunk.type === 'tool-call' && chunk.toolCall) {
        toolCalls.push(chunk.toolCall);
      } else if (chunk.type === 'done' && chunk.usage) {
        usage = chunk.usage;
      } else if (chunk.type === 'error' && chunk.error) {
        throw new Error(chunk.error);
      }
    }

    return { text, toolCalls, usage };
  }
}

export function createAIStreamResponse(
  stream: AsyncIterable<StreamChunk> | AgentStream,
  init?: ResponseInit
): Response {
  if (stream instanceof AgentStream) {
    return stream.toDataStreamResponse(init);
  }
  return new AgentStream(stream).toDataStreamResponse(init);
}
