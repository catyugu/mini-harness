import { randomUUID } from 'node:crypto';
import { Service, type Context, type Plugin } from 'mini-harness/cordis';
import { Check } from 'typebox/value';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionChange } from '@mini-harness/sessions/records';
import { recordIn } from '@mini-harness/sessions/log-api';
import { validAnswer } from '../shared/answers.ts';
import {
  closeReasons,
  type Answer,
  type QuestionEnd,
  type QuestionEvent,
  type QuestionRequest,
  type Questions,
} from '../shared/api.ts';
import { producerId } from './producer.ts';
import { answersSchema, questionsSchema, timeoutSchema } from './schema.ts';

const namespace = 'questions';
type Waiter = (outcome: QuestionEnd | Error) => void;
type Listener = Parameters<Questions['subscribe']>[0];

function setup(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const projections = new Map<string, Map<string, QuestionRequest>>();
  const timers = new Map<string, NodeJS.Timeout>();
  const waiters = new Map<string, Set<Waiter>>();
  const listeners = new Set<Listener>();
  // Session Log change listeners run synchronously before the committed event reaches this projection.
  const committing = new Set<string>();
  let stopping = false;

  function schedule(request: QuestionRequest) {
    const { requestId, presentation, expiresAt } = request;
    const timer = setTimeout(
      () => {
        try {
          if (Date.now() < expiresAt) schedule(request);
          else finish(presentation, { type: 'question.closed', requestId, reason: 'timeout' });
        } catch (error) {
          timers.delete(requestId);
          ctx.logger.warn('Could not expire question %s: %s', requestId, String(error));
        }
      },
      Math.max(0, expiresAt - Date.now()),
    );
    timer.unref();
    timers.set(requestId, timer);
  }

  function apply(projected: Map<string, QuestionRequest>, presentation: string, event: QuestionEvent) {
    const { requestId } = event;
    let request: QuestionRequest;
    if (event.type === 'question.opened') {
      if (projected.has(requestId)) throw new Error('Duplicate question opening: ' + requestId);
      const { type: _, ...opened } = event;
      request = { ...opened, presentation };
    } else {
      const pending = projected.get(requestId);
      if (!pending || pending.end) throw new Error('Question is not pending: ' + requestId);
      request = { ...pending, end: event };
    }
    Object.freeze(request);
    projected.set(requestId, request);
    return request;
  }

  function projection(id: string) {
    sessions.assertAvailable(id);
    let projected = projections.get(id);
    if (!projected) {
      projected = new Map();
      for (const { data } of sessions.pluginRecords<QuestionEvent>(id, namespace)) apply(projected, id, data);
      projections.set(id, projected);
      for (const request of projected.values()) if (!request.end) schedule(request);
    }
    return projected;
  }

  function persist(id: string, data: QuestionEvent) {
    const { requestId } = data;
    const projected = projections.get(id)!;
    if (committing.has(requestId)) throw new DomainError('conflict', 'Question decision is being saved');
    committing.add(requestId);
    try {
      const entry = sessions.log(id).append({ type: 'plugin-record', namespace, scope: 'session', data });
      const record = recordIn<QuestionEvent>(entry, namespace)!;
      const request = apply(projected, id, record.data);
      if (request.end) {
        clearTimeout(timers.get(requestId));
        timers.delete(requestId);
        for (const settle of waiters.get(requestId) ?? []) settle(request.end);
      } else schedule(request);

      // Run feature observers outside the Session Log's commit stack.
      queueMicrotask(() => {
        for (const listener of listeners) {
          try {
            listener(record.data, request);
          } catch (error) {
            ctx.logger.warn('Question observer failed: %s', String(error));
          }
        }
      });
      return request;
    } finally {
      committing.delete(requestId);
    }
  }

  function requireRequest(id: string, requestId: string) {
    const request = projection(id).get(requestId);
    if (!request) throw new DomainError('not_found', 'Question not found');
    return request;
  }

  function validateAnswers(request: QuestionRequest, answers: readonly Answer[]) {
    if (!Check(answersSchema, answers) || answers.length !== request.questions.length)
      throw new DomainError('invalid_input', 'Provide an answer or skip each question');
    const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
    return request.questions.map((question) => {
      const answer = byId.get(question.id);
      if (!answer || !validAnswer(question, answer))
        throw new DomainError('invalid_input', 'Invalid answer for question ' + question.id);
      return answer;
    });
  }

  function finish(id: string, decision: QuestionEnd) {
    const { requestId } = decision;
    const request = requireRequest(id, requestId);
    if (request.end) return request.end;
    const end: QuestionEnd =
      Date.now() >= request.expiresAt
        ? { type: 'question.closed', requestId, reason: 'timeout' }
        : decision.type === 'question.answered'
          ? { ...decision, answers: validateAnswers(request, decision.answers) }
          : decision;
    return persist(id, end).end!;
  }

  function release(id: string, reason: Error) {
    for (const { requestId } of projections.get(id)?.values() ?? []) {
      clearTimeout(timers.get(requestId));
      timers.delete(requestId);
      for (const settle of waiters.get(requestId) ?? []) settle(reason);
    }
    projections.delete(id);
  }

  function changed(event: Event) {
    const { id, deleted } = (event as CustomEvent<SessionChange>).detail;
    if (deleted) release(id, new DomainError('not_found', 'Conversation was deleted'));
  }

  const fault = (event: Event) =>
    release(
      (event as CustomEvent<string>).detail,
      new DomainError('unavailable', 'Conversation log is unavailable'),
    );
  ctx.effect(() => {
    sessions.events.addEventListener('change', changed);
    sessions.events.addEventListener('log-fault', fault);
    return () => {
      sessions.events.removeEventListener('change', changed);
      sessions.events.removeEventListener('log-fault', fault);
    };
  });

  ctx.on('harness/seal', () => {
    stopping = true;
  });
  ctx.effect(() => () => {
    for (const [id, requests] of projections) {
      if (!stopping) {
        for (const request of requests.values()) {
          if (request.end) continue;
          try {
            finish(id, {
              type: 'question.closed',
              requestId: request.requestId,
              reason: 'plugin_disabled',
            });
          } catch (error) {
            ctx.logger.warn('Could not close question %s: %s', request.requestId, String(error));
          }
        }
      }
      release(id, new DOMException('Questions service stopped', 'AbortError'));
    }
    listeners.clear();
  });

  ctx.provide(
    'harnessQuestions',
    Service.track<Questions>({
      open({ presentation, origin, questions, timeout, metadata }) {
        const caller = Service.caller(this);
        caller.fiber.signal.throwIfAborted();
        if (stopping) throw new DomainError('unavailable', 'Questions service is stopping');
        if (
          !Check(questionsSchema, questions) ||
          new Set(questions.map(({ id }) => id)).size !== questions.length
        )
          throw new DomainError('invalid_input', 'Provide questions with distinct IDs');
        if (!Check(timeoutSchema, timeout))
          throw new DomainError('invalid_input', 'Invalid question timeout');
        sessions.assertAvailable(origin.sessionId);
        if (origin.entryId !== null && !sessions.entry(origin.sessionId, origin.entryId))
          throw new DomainError('not_found', 'Question origin entry not found');
        const producer = producerId(caller);
        projection(presentation);
        const requestId = randomUUID();
        return persist(presentation, {
          type: 'question.opened',
          requestId,
          producer,
          origin,
          questions,
          metadata,
          expiresAt: Date.now() + Math.ceil(timeout * 1000),
        });
      },
      get: (id, requestId) => projection(id).get(requestId),
      list: (id) => [...projection(id).values()],
      answer: (id, requestId, answers) => finish(id, { type: 'question.answered', requestId, answers }),
      close(id, requestId, reason) {
        if (!closeReasons.includes(reason))
          throw new DomainError('invalid_input', 'Invalid question close reason');
        return finish(id, { type: 'question.closed', requestId, reason });
      },
      async wait(id, requestId, signal) {
        signal.throwIfAborted();
        const { end } = requireRequest(id, requestId);
        if (end) return end;
        return new Promise<QuestionEnd>((resolve, reject) => {
          const pending = waiters.get(requestId) ?? new Set<Waiter>();
          waiters.set(requestId, pending);
          const cleanup = () => {
            signal.removeEventListener('abort', abort);
            pending.delete(settle);
            if (!pending.size) waiters.delete(requestId);
          };
          const settle: Waiter = (outcome) => {
            cleanup();
            if (outcome instanceof Error) reject(outcome);
            else resolve(outcome);
          };
          const abort = () => {
            cleanup();
            reject(signal.reason);
          };
          pending.add(settle);
          signal.addEventListener('abort', abort, { once: true });
        });
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    }),
  );

  for (const { id } of sessions.list()) {
    if (sessions.logError(id)) continue;
    try {
      projection(id);
    } catch (error) {
      ctx.logger.warn('Could not recover questions for %s: %s', id, String(error));
    }
  }
}

export const metadata = {
  title: 'Questions',
  description: 'Persist questions and accept user answers.',
};

export default {
  inject: ['harnessSessions'],
  provide: ['harnessQuestions'],
  apply: setup,
} satisfies Plugin.Object;
