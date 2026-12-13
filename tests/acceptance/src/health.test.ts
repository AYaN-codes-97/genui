import { ApiErrorBodySchema } from '@genui/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningServer, startServer } from './server.ts';

let server: RunningServer;

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

describe('server process', () => {
  it('answers /health and echoes a request id', async () => {
    const response = await fetch(`${server.baseUrl}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(response.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
  });

  it('answers unknown routes with the shared error body', async () => {
    const response = await fetch(`${server.baseUrl}/no-such-route`, { headers: { 'x-request-id': 'acceptance-404' } });

    expect(response.status).toBe(404);
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body.error).toMatchObject({ code: 'not_found', requestId: 'acceptance-404' });
  });
});
