// Issue #11, from docs/designs/chat-api.md "Routes".
import { randomUUID } from 'node:crypto';
import { ApiErrorBodySchema, ConversationResponseSchema } from '@genui/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningServer, startServer } from './server.ts';

let server: RunningServer;

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

async function createConversation(): Promise<Response> {
  return fetch(`${server.baseUrl}/api/conversations`, { method: 'POST' });
}

describe('POST /api/conversations', () => {
  it('creates an empty conversation', async () => {
    const response = await createConversation();

    expect(response.status).toBe(201);
    const { conversation } = ConversationResponseSchema.parse(await response.json());
    expect(conversation.messages).toEqual([]);
  });

  it('gives each conversation its own id', async () => {
    const first = ConversationResponseSchema.parse(await (await createConversation()).json());
    const second = ConversationResponseSchema.parse(await (await createConversation()).json());

    expect(first.conversation.id).not.toBe(second.conversation.id);
  });
});

describe('GET /api/conversations/:id', () => {
  it('returns a conversation created earlier', async () => {
    const created = ConversationResponseSchema.parse(await (await createConversation()).json());

    const response = await fetch(`${server.baseUrl}/api/conversations/${created.conversation.id}`);

    expect(response.status).toBe(200);
    const { conversation } = ConversationResponseSchema.parse(await response.json());
    expect(conversation).toEqual(created.conversation);
  });

  it.each([
    ['an unknown id', randomUUID()],
    ['an id that is not a UUID', 'not-a-uuid'],
  ])('answers 404 not_found for %s', async (_case, id) => {
    const response = await fetch(`${server.baseUrl}/api/conversations/${id}`, { headers: { 'x-request-id': 'acceptance-get-404' } });

    expect(response.status).toBe(404);
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body.error).toMatchObject({ code: 'not_found', requestId: 'acceptance-get-404' });
  });
});
