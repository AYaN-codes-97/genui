import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { ApiErrorBodySchema, ChatStreamEventSchema, ConversationResponseSchema } from '@genui/shared';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createApp } from './app.ts';
import { createMemoryRepository } from './conversations/memory-repository.ts';
import { createFakeProvider } from './llm/fake-provider.ts';
import type { LlmProvider } from './llm/provider.ts';

async function setup(provider: LlmProvider) {
  const repository = createMemoryRepository();
  const conversation = await repository.create();
  const server = createApp({ repository, provider }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => server[Symbol.asyncDispose]());
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  const url = `http://127.0.0.1:${address.port}/api/conversations/${conversation.id}`;
  const send = (body: unknown, signal?: AbortSignal) => fetch(`${url}/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  return { repository, conversation, url, send };
}

async function events(response: Response) {
  const body = await response.text();
  return body.split('\n\n').filter((frame) => frame.startsWith('event: ')).map((frame) => {
    const data = frame.split('\n').find((line) => line.startsWith('data: '));
    if (!data) throw new Error('Missing data');
    return ChatStreamEventSchema.parse(JSON.parse(data.slice(6)));
  });
}

it('streams ordered events and stores metadata and complete history with provider steps', async () => {
  const usage = { inputTokens: 1, outputTokens: 2, thoughtTokens: 0, cachedTokens: 0, totalTokens: 3 };
  const provider = createFakeProvider([
    { type: 'text', delta: 'Hello' }, { type: 'text', delta: ' world' },
    { type: 'completed', finishReason: 'stop', usage, providerSteps: ['opaque'] },
    { type: 'text', delta: 'must not appear' },
  ]);
  const { conversation, repository, url, send } = await setup(provider);
  const oldId = randomUUID();
  await repository.appendMessage(conversation.id, { message: {
    id: oldId, conversationId: conversation.id, role: 'assistant', status: 'complete',
    createdAt: conversation.createdAt, parts: [{ type: 'text', text: 'old' }],
  }, providerSteps: ['previous'] });
  await repository.appendMessage(conversation.id, { message: {
    id: randomUUID(), conversationId: conversation.id, role: 'assistant', status: 'aborted',
    createdAt: conversation.createdAt, parts: [{ type: 'text', text: 'excluded' }],
  } });
  const userId = randomUUID();
  const response = await send({ clientMessageId: userId, text: ' hi ' });
  expect(response.status).toBe(200);
  const frames = await events(response);
  expect(frames.map((frame) => frame.type)).toEqual(['message.started', 'text.delta', 'text.delta', 'message.completed']);
  expect(provider.histories).toEqual([[{ role: 'assistant', text: 'old', providerSteps: ['previous'] }, { role: 'user', text: 'hi' }]]);
  const { conversation: read } = ConversationResponseSchema.parse(await (await fetch(url)).json());
  expect(read.messages.at(-1)).toMatchObject({
    role: 'assistant', status: 'complete', parts: [{ type: 'text', text: 'Hello world' }],
    metadata: { model: 'fake', finishReason: 'stop', usage, ttftMs: expect.any(Number), durationMs: expect.any(Number) },
  });
  expect((await repository.get(conversation.id))?.messages.at(-1)?.providerSteps).toEqual(['opaque']);
});

it.each([
  ['provider_rate_limited', true], ['provider_unavailable', true], ['content_blocked', false], ['internal', false],
] as const)('maps provider failure %s to a terminal error', async (code, retryable) => {
  const provider = createFakeProvider([{ type: 'text', delta: 'partial' }, { type: 'failed', code, message: 'failure' }]);
  const { url, send } = await setup(provider);
  const frames = await events(await send({ clientMessageId: randomUUID(), text: 'hi' }));
  expect(frames.map((frame) => frame.type)).toEqual(['message.started', 'text.delta', 'error']);
  expect(frames.at(-1)).toMatchObject({ code, message: 'failure', retryable });
  const { conversation } = ConversationResponseSchema.parse(await (await fetch(url)).json());
  expect(conversation.messages.at(-1)).toMatchObject({ status: 'error', error: { code, message: 'failure' } });
});

it('hides thrown provider errors and terminates the stream', async () => {
  const provider: LlmProvider = { model: 'fake', streamReply() { throw new Error('secret exception'); } };
  const { send } = await setup(provider);
  const response = await send({ clientMessageId: randomUUID(), text: 'hi' });
  const text = await response.text();
  expect(text).not.toContain('secret exception');
  expect(text).toContain('"code":"internal"');
  expect(text).toContain('"message":"Internal error"');
});

it('treats a provider that ends without a terminal event as an internal error', async () => {
  const { send, url } = await setup(createFakeProvider([{ type: 'text', delta: 'partial' }]));
  const frames = await events(await send({ clientMessageId: randomUUID(), text: 'hi' }));
  expect(frames.map((frame) => frame.type)).toEqual(['message.started', 'text.delta', 'error']);
  expect(frames.at(-1)).toMatchObject({ code: 'internal', retryable: false });
  const { conversation } = ConversationResponseSchema.parse(await (await fetch(url)).json());
  expect(conversation.messages.at(-1)).toMatchObject({ status: 'error', parts: [{ type: 'text', text: 'partial' }] });
});

it('closes the provider iterator after its terminal event', async () => {
  let closed = false;
  const provider: LlmProvider = {
    model: 'fake',
    async *streamReply() {
      try {
        yield { type: 'completed', finishReason: 'stop' };
        yield { type: 'text', delta: 'unexpected' };
      } finally {
        closed = true;
      }
    },
  };
  const { send } = await setup(provider);
  expect((await events(await send({ clientMessageId: randomUUID(), text: 'hi' }))).map((event) => event.type))
    .toEqual(['message.started', 'message.completed']);
  await expect.poll(() => closed).toBe(true);
});

it('validates input and rejects unknown, duplicate and concurrent requests', async () => {
  const provider = createFakeProvider([{ type: 'completed', finishReason: 'stop', delayMs: 200 }]);
  const { send, conversation } = await setup(provider);
  const invalid = await send({ text: '' });
  expect(invalid.status).toBe(400);
  expect(ApiErrorBodySchema.parse(await invalid.json()).error.details).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'clientMessageId' }), expect.objectContaining({ path: 'text' }),
  ]));
  const id = randomUUID();
  const first = await send({ clientMessageId: id, text: 'hi' });
  const concurrent = await send({ clientMessageId: randomUUID(), text: 'hi' });
  expect(concurrent.status).toBe(409);
  expect(ApiErrorBodySchema.parse(await concurrent.json()).error.code).toBe('conflict');
  await events(first);
  const duplicate = await send({ clientMessageId: id, text: 'hi' });
  expect(duplicate.status).toBe(409);
  const unknown = await fetch(first.url.replace(conversation.id, randomUUID()), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: randomUUID(), text: 'hi' }),
  });
  expect(unknown.status).toBe(404);
});

it('rejects concurrent requests even while the initial repository read is pending', async () => {
  const { send, repository } = await setup(createFakeProvider([{ type: 'completed', finishReason: 'stop' }]));
  const get = repository.get.bind(repository);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reading!: () => void;
  const entered = new Promise<void>((resolve) => { reading = resolve; });
  vi.spyOn(repository, 'get').mockImplementation(async (id) => {
    reading();
    await gate;
    return get(id);
  });
  const first = send({ clientMessageId: randomUUID(), text: 'first' });
  await entered;
  try {
    const second = await send({ clientMessageId: randomUUID(), text: 'second' });
    expect(second.status).toBe(409);
  } finally {
    release();
  }
  expect((await events(await first)).at(-1)?.type).toBe('message.completed');
});

it('aborts the provider and stores partial text when the client disconnects', async () => {
  let signal: AbortSignal | undefined;
  const provider: LlmProvider = {
    model: 'fake',
    async *streamReply(input) {
      signal = input.signal;
      yield { type: 'text', delta: 'partial' };
      await new Promise<void>((resolve) => input.signal.addEventListener('abort', () => resolve(), { once: true }));
    },
  };
  const { send, url } = await setup(provider);
  const controller = new AbortController();
  const response = await send({ clientMessageId: randomUUID(), text: 'hi' }, controller.signal);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response body');
  let received = '';
  while (!received.includes('text.delta')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('Stream ended early');
    received += new TextDecoder().decode(chunk.value);
  }
  controller.abort();
  await expect.poll(() => signal?.aborted).toBe(true);
  await expect.poll(async () => {
    const { conversation } = ConversationResponseSchema.parse(await (await fetch(url)).json());
    return conversation.messages.at(-1);
  }).toMatchObject({ status: 'aborted', parts: [{ type: 'text', text: 'partial' }] });
});
