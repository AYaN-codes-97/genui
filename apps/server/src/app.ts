import { randomUUID } from 'node:crypto';
import { IdSchema, type ApiErrorBody, type ConversationResponse } from '@genui/shared';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { z } from 'zod';
import { toConversation, type ConversationRepository } from './conversations/repository.ts';
import type { LlmProvider } from './llm/provider.ts';
import { messageRoute } from './messages.ts';

export type AppDeps = { readonly repository: ConversationRepository; readonly provider: LlmProvider };

const RequestIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);

const jsonErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (!(error instanceof Error && 'type' in error &&
    (error.type === 'entity.parse.failed' || error.type === 'entity.too.large'))) {
    next(error);
    return;
  }
  const body: ApiErrorBody = {
    error: { code: 'validation_failed', message: 'Invalid or oversized JSON', requestId: res.locals.requestId },
  };
  res.status(400).json(body);
};

// Express decodes route parameters before the UUID check runs.
const invalidParameter: ErrorRequestHandler = (error: unknown, _req, _res, next) => {
  if (error instanceof URIError && 'status' in error && error.status === 400) return next();
  next(error);
};

const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const body: ApiErrorBody = {
    error: { code: 'internal', message: 'Internal server error', requestId: res.locals.requestId },
  };
  res.status(500).json(body);
};

export function createApp(deps: AppDeps, registerRoutes?: (app: Express) => void): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    const parsed = RequestIdSchema.safeParse(req.get('x-request-id'));
    const requestId = parsed.success ? parsed.data : randomUUID();
    res.setHeader('x-request-id', requestId);
    res.locals.requestId = requestId;
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/conversations', express.json({ limit: '64kb' }), jsonErrorHandler);

  app.post('/api/conversations', (_req, res, next) => {
    return deps.repository.create().then((stored) => {
      res.status(201).json({ conversation: toConversation(stored) } satisfies ConversationResponse);
    }).catch(next);
  });

  app.get('/api/conversations/:id', (req, res, next) => {
    const id = IdSchema.safeParse(req.params.id);
    if (!id.success) return next();
    return deps.repository.get(id.data).then((stored) => {
      if (!stored) return next();
      res.json({ conversation: toConversation(stored) } satisfies ConversationResponse);
    }).catch(next);
  });

  app.post('/api/conversations/:id/messages', messageRoute(deps.repository, deps.provider));

  app.use('/api/conversations', invalidParameter);

  registerRoutes?.(app);

  app.use((_req, res) => {
    const body: ApiErrorBody = {
      error: { code: 'not_found', message: 'Not found', requestId: res.locals.requestId },
    };
    res.status(404).json(body);
  });

  app.use(errorHandler);

  return app;
}
