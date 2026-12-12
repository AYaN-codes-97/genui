// Issue #12, from docs/designs/chat-api.md "Streaming a reply" and "Echo provider",
// and docs/architecture/stream-protocol.md. The server runs without GEMINI_API_KEY, so it uses the echo provider.
import { randomUUID } from 'node:crypto';
import { ApiErrorBodySchema, ConversationResponseSchema, MAX_MESSAGE_CHARS } from '@genui/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Frame, parseFrames, postJson } from './http.ts';
import { type RunningServer, startServer } from './server.ts';

let server: RunningServer;

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

async function newConversationId(): Promise<string> {
  const response = await fetch(`${server.baseUrl}/api/conversations`, { method: 'POST' });
  return ConversationResponseSchema.parse(await response.json()).conversation.id;
}

function messagesUrl(conversationId: string): string {
  return `${server.baseUrl}/api/conversations/${conversationId}/messages`;
}

async function send(conversationId: string, text: string, clientMessageId = randomUUID()): Promise<{ response: Response; frames: Frame[] }> {
  const response = await postJson(messagesUrl(conversationId), { clientMessageId, text });
  const frames = response.ok ? parseFrames(await response.text()) : [];
  return { response, frames };
}

describe('POST /api/conversations/:id/messages, streaming', () => {
  it('streams the echo reply as started, deltas that rebuild the text, then completed', async () => {
    const conversationId = await newConversationId();
    const clientMessageId = randomUUID();
    const text = 'Hello there,  streaming\tworld!';

    const { response, frames } = await send(conversationId, text, clientMessageId);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const [first, ...rest] = frames.map((frame) => frame.data);
    const last = rest.at(-1);
    expect(first).toMatchObject({ type: 'message.started', conversationId, userMessageId: clientMessageId, model: 'echo' });
    expect(last).toMatchObject({ type: 'message.completed', finishReason: 'stop' });
    const deltas = rest.slice(0, -1);
    expect(deltas.every((event) => event.type === 'text.delta')).toBe(true);
    expect(deltas.map((event) => (event.type === 'text.delta' ? event.delta : '')).join('')).toBe(text);
    if (first?.type !== 'message.started') throw new Error('expected message.started first');
    expect(rest.every((event) => 'messageId' in event && event.messageId === first.messageId)).toBe(true);
  });

  it('names each SSE frame after its event type', async () => {
    const { frames } = await send(await newConversationId(), 'one two');

    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) expect(frame.event).toBe(frame.data.type);
  });

  it('stores the user message and the completed reply', async () => {
    const conversationId = await newConversationId();
    const clientMessageId = randomUUID();
    const { frames } = await send(conversationId, 'Remember this', clientMessageId);
    const started = frames[0]?.data;
    if (started?.type !== 'message.started') throw new Error('expected message.started first');

    const response = await fetch(`${server.baseUrl}/api/conversations/${conversationId}`);
    const { conversation } = ConversationResponseSchema.parse(await response.json());

    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[0]).toMatchObject({
      id: clientMessageId,
      role: 'user',
      status: 'complete',
      parts: [{ type: 'text', text: 'Remember this' }],
    });
    expect(conversation.messages[1]).toMatchObject({
      id: started.messageId,
      role: 'assistant',
      status: 'complete',
      parts: [{ type: 'text', text: 'Remember this' }],
      metadata: { model: 'echo', finishReason: 'stop' },
    });
  });

  it('keeps every turn in order across several messages', async () => {
    const conversationId = await newConversationId();
    await send(conversationId, 'first');
    await send(conversationId, 'second');

    const response = await fetch(`${server.baseUrl}/api/conversations/${conversationId}`);
    const { conversation } = ConversationResponseSchema.parse(await response.json());

    expect(conversation.messages.map((message) => [message.role, message.parts])).toEqual([
      ['user', [{ type: 'text', text: 'first' }]],
      ['assistant', [{ type: 'text', text: 'first' }]],
      ['user', [{ type: 'text', text: 'second' }]],
      ['assistant', [{ type: 'text', text: 'second' }]],
    ]);
  });
});

describe('POST /api/conversations/:id/messages, errors before the stream', () => {
  it('answers 404 not_found for an unknown conversation', async () => {
    const response = await postJson(messagesUrl(randomUUID()), { clientMessageId: randomUUID(), text: 'hi' });

    expect(response.status).toBe(404);
    expect(ApiErrorBodySchema.parse(await response.json()).error.code).toBe('not_found');
  });

  it('answers 409 conflict when the clientMessageId was already used', async () => {
    const conversationId = await newConversationId();
    const clientMessageId = randomUUID();
    await send(conversationId, 'once', clientMessageId);

    const response = await postJson(messagesUrl(conversationId), { clientMessageId, text: 'twice' });

    expect(response.status).toBe(409);
    expect(ApiErrorBodySchema.parse(await response.json()).error.code).toBe('conflict');
  });

  it.each([
    ['a clientMessageId that is not a UUID', { clientMessageId: 'abc', text: 'hi' }, 'clientMessageId'],
    ['missing text', { clientMessageId: randomUUID() }, 'text'],
    ['blank text', { clientMessageId: randomUUID(), text: '   ' }, 'text'],
    ['text over the limit', { clientMessageId: randomUUID(), text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) }, 'text'],
  ])('answers 400 validation_failed with details for %s', async (_case, body, field) => {
    const response = await postJson(messagesUrl(await newConversationId()), body);

    expect(response.status).toBe(400);
    const { error } = ApiErrorBodySchema.parse(await response.json());
    expect(error.code).toBe('validation_failed');
    expect(error.details?.some((detail) => detail.path.includes(field))).toBe(true);
  });

  it('answers 400 validation_failed, not 500, for malformed JSON', async () => {
    const response = await fetch(messagesUrl(await newConversationId()), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"clientMessageId": ',
    });

    expect(response.status).toBe(400);
    expect(ApiErrorBodySchema.parse(await response.json()).error.code).toBe('validation_failed');
  });

  it('answers 400 validation_failed, not 500, for a body over 64 kB', async () => {
    const response = await postJson(messagesUrl(await newConversationId()), { clientMessageId: randomUUID(), text: 'x'.repeat(70_000) });

    expect(response.status).toBe(400);
    expect(ApiErrorBodySchema.parse(await response.json()).error.code).toBe('validation_failed');
  });
});
