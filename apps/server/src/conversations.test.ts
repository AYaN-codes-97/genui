import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { ApiErrorBodySchema, ConversationResponseSchema, type Message } from '@genui/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from './app.ts';
import { createMemoryRepository } from './conversations/memory-repository.ts';
import type { ConversationRepository } from './conversations/repository.ts';
import { createEchoProvider } from './llm/fake-provider.ts';

let repository: ConversationRepository;
let url: string;

beforeEach(async () => {
  repository = createMemoryRepository();
  const server = createApp({ repository, provider: createEchoProvider() }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  url = `http://127.0.0.1:${address.port}/api/conversations`;
  return () => server[Symbol.asyncDispose]();
});

it('creates an empty conversation in the injected repository and reads it back', async () => {
  const created = await fetch(url, { method: 'POST' });
  expect(created.status).toBe(201);
  const { conversation } = ConversationResponseSchema.parse(await created.json());
  expect(conversation.messages).toEqual([]);
  expect(await repository.get(conversation.id)).toEqual(conversation);
  const read = await fetch(`${url}/${conversation.id}`);
  expect(read.status).toBe(200);
  expect(ConversationResponseSchema.parse(await read.json())).toEqual({ conversation });
});

it('returns public messages without stored provider steps on the wire', async () => {
  const { id, createdAt } = await repository.create();
  const message: Message = {
    id: randomUUID(), conversationId: id, createdAt, role: 'assistant', status: 'complete',
    parts: [{ type: 'text', text: 'reply' }],
  };
  await repository.appendMessage(id, { message, providerSteps: ['private'] });
  const response = await fetch(`${url}/${id}`);
  expect(response.status).toBe(200);
  const raw: unknown = await response.json();
  const parsed = ConversationResponseSchema.parse(raw);
  expect(parsed.conversation.messages).toEqual([message]);
  expect(raw).toEqual(parsed);
});

it.each([['invalid', 0], ['%ZZ', 0], [randomUUID(), 1]] as const)('returns not_found for %s', async (id, lookups) => {
  const get = vi.spyOn(repository, 'get');
  const response = await fetch(`${url}/${id}`);
  expect(response.status).toBe(404);
  const { error } = ApiErrorBodySchema.parse(await response.json());
  expect(error.code).toBe('not_found');
  expect(error.requestId).toBe(response.headers.get('x-request-id'));
  expect(get).toHaveBeenCalledTimes(lookups);
});

it('keeps repository failures private and distinct from JSON parsing failures', async () => {
  vi.spyOn(repository, 'create').mockRejectedValue(new SyntaxError('private failure'));
  const response = await fetch(url, { method: 'POST' });
  expect(response.status).toBe(500);
  const text = await response.text();
  expect(ApiErrorBodySchema.parse(JSON.parse(text)).error.code).toBe('internal');
  expect(text).not.toContain('private failure');
});

const atLimit = JSON.stringify({ x: 'é'.repeat((64 * 1024 - 8) / 2) });
const headers = { 'content-type': 'application/json', 'x-request-id': 'json-test' };

it('accepts exactly 64 KiB of UTF-8 JSON', async () => {
  expect(Buffer.byteLength(atLimit)).toBe(65536);
  const response = await fetch(url, { method: 'POST', headers, body: atLimit });
  expect(response.status).toBe(201);
  expect(ConversationResponseSchema.parse(await response.json()).conversation.messages).toEqual([]);
});

it.each([
  ['malformed', '{"x":'],
  ['one byte over the limit', `${atLimit} `],
])('rejects JSON (%s) before creating a conversation', async (_case, body) => {
  const create = vi.spyOn(repository, 'create');
  const response = await fetch(url, { method: 'POST', headers, body });
  expect(response.status).toBe(400);
  const { error } = ApiErrorBodySchema.parse(await response.json());
  expect(error.code).toBe('validation_failed');
  expect(error.requestId).toBe('json-test');
  expect(create).not.toHaveBeenCalled();
});