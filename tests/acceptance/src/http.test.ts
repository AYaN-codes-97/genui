import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { readFrames } from './http.ts';

it('yields a complete delta while the producer is paused, even across UTF-8 and CRLF splits', async () => {
  const messageId = randomUUID();
  const delta = { type: 'text.delta', messageId, delta: 'café ' };
  const done = { type: 'message.completed', messageId, finishReason: 'stop' };
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const frames = readFrames(new Response(stream.readable));
  const encoder = new TextEncoder();
  const first = frames.next();
  const bytes = encoder.encode(`: ping\r\n\r\nevent: text.delta\r\ndata: ${JSON.stringify(delta)}\r\n\r\n`);
  const split = bytes.indexOf(0xc3) + 1;
  await writer.write(bytes.slice(0, split));
  await writer.write(bytes.slice(split, -1));
  await writer.write(bytes.slice(-1));
  expect((await first).value).toEqual({ event: delta.type, data: delta });

  const next = frames.next();
  await writer.write(encoder.encode(`: ping\n\nevent: message.completed\ndata: ${JSON.stringify(done)}\n\n`));
  await writer.close();
  expect((await next).value).toEqual({ event: done.type, data: done });
  expect((await frames.next()).done).toBe(true);
});

it('rejects a final frame missing its blank line', async () => {
  const data = { type: 'text.delta', messageId: randomUUID(), delta: 'partial' };
  const frames = readFrames(new Response(`event: text.delta\ndata: ${JSON.stringify(data)}\n`));
  await expect(frames.next()).rejects.toThrow(/incomplete SSE frame/);
});