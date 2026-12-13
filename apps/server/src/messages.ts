import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { IdSchema, SendMessageRequestSchema, type ApiErrorBody } from '@genui/shared';
import type { RequestHandler } from 'express';
import { RepositoryError, type ConversationRepository, type StoredMessage } from './conversations/repository.ts';
import { openEventStream } from './http/event-stream.ts';
import type { LlmFailureCode, LlmProvider } from './llm/provider.ts';

export function messageRoute(repository: ConversationRepository, provider: LlmProvider): RequestHandler {
  const active = new Set<string>();

  return async (req, res, next) => {
    const body = SendMessageRequestSchema.safeParse(req.body);
    if (!body.success) {
      const error: ApiErrorBody = { error: {
        code: 'validation_failed', message: 'Invalid message', requestId: res.locals.requestId,
        details: body.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      } };
      res.status(400).json(error);
      return;
    }
    const id = IdSchema.safeParse(req.params.id);
    if (!id.success) return next();
    const conversationId = id.data;
    const sendConflict = () => {
      const error: ApiErrorBody = { error: { code: 'conflict', message: 'Conflict', requestId: res.locals.requestId } };
      res.status(409).json(error);
    };
    if (active.has(conversationId)) return sendConflict();
    active.add(conversationId);
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.once('close', onClose);
    let assistantId: string | undefined;
    let text = '';
    let streamOpened = false;
    try {
      const conversation = await repository.get(conversationId);
      if (!conversation) return next();
      if (conversation.messages.some(({ message }) =>
        message.id === body.data.clientMessageId || (message.role === 'assistant' && message.status === 'streaming'))) {
        return sendConflict();
      }
      const createdAt = new Date().toISOString();
      const user = {
        id: body.data.clientMessageId, conversationId, role: 'user' as const, status: 'complete' as const,
        parts: [{ type: 'text' as const, text: body.data.text }], createdAt,
      };
      await repository.appendMessage(conversationId, { message: user });
      assistantId = randomUUID();
      await repository.appendMessage(conversationId, { message: {
        id: assistantId, conversationId, role: 'assistant', status: 'streaming', parts: [], createdAt,
      } });
      if (res.destroyed) controller.abort();
      if (controller.signal.aborted) return;
      const stream = openEventStream(res);
      streamOpened = true;
      const messageId = assistantId;
      const started = performance.now();
      let ttftMs: number | undefined;
      stream.send({ type: 'message.started', conversationId, userMessageId: user.id, messageId, model: provider.model, createdAt });
      const history = [...conversation.messages, { message: user } satisfies StoredMessage]
        .filter(({ message }) => message.status === 'complete')
        .map((item) => ({
          role: item.message.role, text: item.message.parts.map((part) => part.text).join(''),
          ...('providerSteps' in item && item.providerSteps !== undefined ? { providerSteps: item.providerSteps } : {}),
        }));
      const abort = new Promise<undefined>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
        if (controller.signal.aborted) resolve(undefined);
      });
      const fail = async (code: LlmFailureCode, message: string) => {
        await repository.updateMessage(conversationId, messageId, {
          status: 'error', parts: [{ type: 'text', text }], error: { code, message },
        });
        if (!controller.signal.aborted) {
          stream.send({ type: 'error', messageId, code, message,
            retryable: code === 'provider_rate_limited' || code === 'provider_unavailable', requestId: res.locals.requestId });
        }
      };
      try {
        const iterator = provider.streamReply({ history, signal: controller.signal })[Symbol.asyncIterator]();
        try {
          while (!controller.signal.aborted) {
            const result = await Promise.race([iterator.next(), abort]);
            if (!result || controller.signal.aborted) break;
            if (result.done) {
              await fail('internal', 'Internal error');
              break;
            }
            const event = result.value;
            if (event.type === 'text') {
              ttftMs ??= performance.now() - started;
              text += event.delta;
              stream.send({ type: 'text.delta', messageId, delta: event.delta });
            } else if (event.type === 'completed') {
              await repository.updateMessage(conversationId, messageId, {
                status: 'complete', parts: [{ type: 'text', text }],
                metadata: { model: provider.model, finishReason: event.finishReason, usage: event.usage,
                  ttftMs, durationMs: performance.now() - started },
                providerSteps: event.providerSteps,
              });
              if (!controller.signal.aborted) {
                stream.send({ type: 'message.completed', messageId, finishReason: event.finishReason, usage: event.usage });
              }
              break;
            } else {
              await fail(event.code, event.message);
              break;
            }
          }
        } finally {
          void (async () => {
            try {
              await iterator.return?.();
            } catch {
              return;
            }
          })();
        }
      } catch {
        if (!controller.signal.aborted) await fail('internal', 'Internal error');
      } finally {
        if (!controller.signal.aborted) {
          res.off('close', onClose);
          stream.close();
        }
      }
    } catch (error) {
      if (!streamOpened && error instanceof RepositoryError && error.code === 'conflict') sendConflict();
      else if (!streamOpened && error instanceof RepositoryError && error.code === 'not_found') next();
      else next(error);
    } finally {
      if (controller.signal.aborted && assistantId) {
        try {
          await repository.updateMessage(conversationId, assistantId, { status: 'aborted', parts: [{ type: 'text', text }] });
        } catch (error) {
          next(error);
        }
      }
      res.off('close', onClose);
      active.delete(conversationId);
    }
  };
}
