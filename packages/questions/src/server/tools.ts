import { Type } from 'typebox';
import type { Plugin, Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { defineTool } from '@mini-harness/tools/api';
import type { SessionChange } from '@mini-harness/sessions/records';
import type { CloseReason, QuestionRequest, QuestionEnd } from '../shared/api.ts';
import { questionCall, questionResult, type QuestionCall } from '../shared/tool-result.ts';
import { producerId } from './producer.ts';
import { modes, questionsSchema, timeoutSchema } from './schema.ts';

const askName = 'ask_user_question';
const closeName = 'close_question';
const tags = ['readOnly'];

function result<T extends { requestId: string }>(data: T) {
  return {
    state: 'finished' as const,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    details: { requestId: data.requestId },
    detailKeys: ['requestId'],
  };
}

function inboxReply(request: QuestionRequest, end: QuestionEnd) {
  const result = questionResult(end);
  if (end.type === 'question.closed') {
    return {
      ...result,
      questions: request.questions.map(({ id, text }) => ({ id, text })),
    };
  }
  return {
    ...result,
    answers: end.answers.map((answer, index) => {
      const question = request.questions[index];
      if ('skipped' in answer) return { ...answer, question: question.text };
      return {
        ...answer,
        question: question.text,
        selectedOptions: answer.selection.map((option) => question.options[option].label),
      };
    }),
  };
}

function setup(ctx: Context) {
  const {
    harnessQuestions: questions,
    harnessSessions: sessions,
    harnessConversationExecution: execution,
  } = ctx;
  const producer = producerId(ctx);
  const blocked = new Map<string, number>();
  // The Session Log and Inbox own delivery state. These IDs only schedule retries when capacity frees.
  const retry = new Map<string, Set<string>>();
  let stopping = false;
  let recovered = false;

  const visible = (id: string) => sessions.get(id)?.ownerId === null;
  function authorize(caller: Context, id: string, name: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!visible(id) || caller.get('harnessToolPolicy')?.(id, { name, tags }) === false)
      throw new DomainError('forbidden', 'Only the root conversation may use this question tool');
  }

  function owned(request: QuestionRequest) {
    if (request.producer === producer && request.origin.sessionId === request.presentation)
      return questionCall(request.metadata);
  }

  function onBranch(request: QuestionRequest) {
    const { origin } = request;
    if (sessions.logError(origin.sessionId))
      throw new DomainError('unavailable', 'Question origin log is unavailable');
    const ancestors = sessions.historyPosition(origin.sessionId)?.ancestors();
    if (ancestors) {
      for (const id of ancestors) if (id === origin.entryId) return true;
    }
    return false;
  }

  function deliver(request: QuestionRequest, end: QuestionEnd) {
    const { presentation: id, requestId } = request;
    const pending = retry.get(id) ?? new Set<string>();
    try {
      const messageId = 'question:' + requestId;
      if (!execution.hasInbox(id, messageId) && onBranch(request)) {
        execution.send(id, {
          messageId,
          mode: 'steer',
          origin: { source: 'plugin', label: 'User question' },
          message: 'User response to a question\n' + JSON.stringify(inboxReply(request, end)),
        });
      }
      pending.delete(requestId);
      if (!pending.size) retry.delete(id);
    } catch (error) {
      if (!pending.has(requestId))
        ctx.logger.warn('Could not deliver question %s: %s', requestId, String(error));
      pending.add(requestId);
      retry.set(id, pending);
    }
  }

  function deliverReply(request: QuestionRequest, end: QuestionEnd) {
    if (stopping || !sessions.get(request.presentation)) return;
    if (end.type === 'question.answered' || end.reason === 'declined') deliver(request, end);
  }

  function close(request: QuestionRequest, reason: CloseReason) {
    try {
      questions.close(request.presentation, request.requestId, reason);
    } catch (error) {
      ctx.logger.warn('Could not close question %s: %s', request.requestId, String(error));
    }
  }

  function recover() {
    if (recovered) return;
    recovered = true;
    for (const { id } of sessions.list()) {
      if (sessions.logError(id)) continue;
      for (const request of questions.list(id)) {
        const call = owned(request);
        if (!call) continue;
        if (request.end) {
          if (call.mode === 'non_blocking') deliverReply(request, request.end);
        } else if (call.mode === 'blocking' && execution.currentRun(id)?.id !== call.runId) {
          close(request, 'interrupted');
        } else if (!onBranch(request)) close(request, 'branch_changed');
      }
    }
  }

  ctx.on('harness/start', recover);
  ctx.on('profile/committed', recover);
  ctx.on('harness/seal', () => {
    stopping = true;
  });
  ctx.on('conversation/waiting-for-user', (id) => {
    if (blocked.has(id)) return true;
  });
  ctx.on('conversation/inbox-changed', (id) => {
    if (!retry.has(id)) return;
    queueMicrotask(() => {
      if (ctx.fiber.signal.aborted || stopping || sessions.logError(id) || !sessions.get(id)) return;
      for (const requestId of [...(retry.get(id) ?? [])]) {
        const request = questions.get(id, requestId);
        if (request?.end) deliverReply(request, request.end);
      }
    });
  });
  ctx.effect(() =>
    questions.subscribe((event, request) => {
      if (event.type !== 'question.opened' && owned(request)?.mode === 'non_blocking')
        deliverReply(request, event);
    }),
  );
  ctx.effect(() => {
    const change = (event: Event) => {
      const { id, deleted, commit } = (event as CustomEvent<SessionChange>).detail;
      if (deleted) retry.delete(id);
      if (!commit || commit.leafId === commit.previousLeafId) return;
      if (commit.entry.type !== 'branch-selection' && commit.entry.parentId === commit.previousLeafId) return;
      for (const request of questions.list(id)) {
        if (!request.end && owned(request) && !onBranch(request)) close(request, 'branch_changed');
      }
    };
    sessions.events.addEventListener('change', change);
    return () => sessions.events.removeEventListener('change', change);
  });
  ctx.effect(() => () => {
    if (stopping) return;
    for (const { id } of sessions.list()) {
      if (sessions.logError(id)) continue;
      for (const request of questions.list(id))
        if (!request.end && owned(request)) close(request, 'plugin_disabled');
    }
  });

  ctx.effect(() =>
    ctx.harnessTools.register({
      name: askName,
      visible,
      resolve: (id, caller = ctx) =>
        defineTool({
          name: askName,
          label: 'Ask the user',
          description:
            'Ask the user one or more questions. A question with no options accepts text. By default, wait up to 300 seconds. Use non_blocking to keep working and receive the response later.',
          tags,
          parameters: Type.Object(
            {
              mode: Type.Optional(modes),
              timeout: Type.Optional(timeoutSchema),
              questions: questionsSchema,
            },
            { additionalProperties: false },
          ),
          async execute(
            { mode = 'blocking', timeout = 300, questions: batch },
            { executionId, callId, signal },
          ) {
            authorize(caller, id, askName, signal);
            if (!executionId)
              throw new DomainError('invalid_input', 'Questions require an active conversation Run');
            const { entryId } = execution.toolCallPosition(id, executionId, callId);
            const request = questions.open({
              presentation: id,
              origin: { sessionId: id, entryId },
              questions: batch,
              timeout,
              metadata: { runId: executionId, callId, mode } satisfies QuestionCall,
            });
            const { requestId, expiresAt } = request;
            if (mode === 'non_blocking') return result({ requestId, status: 'pending', expiresAt });
            blocked.set(id, (blocked.get(id) ?? 0) + 1);
            ctx.emit('conversation/waiting-for-user-changed', id);
            try {
              return result(questionResult(await questions.wait(id, requestId, signal)));
            } finally {
              if (signal.aborted && !stopping)
                close(request, ctx.fiber.signal.aborted ? 'plugin_disabled' : 'cancelled');
              const count = blocked.get(id)! - 1;
              if (count) blocked.set(id, count);
              else blocked.delete(id);
              ctx.emit('conversation/waiting-for-user-changed', id);
            }
          },
        }),
    }),
  );

  ctx.effect(() =>
    ctx.harnessTools.register({
      name: closeName,
      visible,
      resolve: (id, caller = ctx) =>
        defineTool({
          name: closeName,
          label: 'Close user question',
          description: 'Close a non-blocking question previously opened in this conversation.',
          tags,
          parameters: Type.Object(
            { requestId: Type.String({ minLength: 1 }) },
            { additionalProperties: false },
          ),
          async execute({ requestId }, { signal }) {
            authorize(caller, id, closeName, signal);
            const request = questions.get(id, requestId);
            if (!request || owned(request)?.mode !== 'non_blocking')
              throw new DomainError('not_found', 'Non-blocking question not found');
            return result(questionResult(questions.close(id, requestId, 'model')));
          },
        }),
    }),
  );
}

export const metadata = {
  title: 'Question tools',
  description: 'Let the main agent ask users questions and close its pending non-blocking requests.',
};

export default {
  inject: ['harnessQuestions', 'harnessSessions', 'harnessConversationExecution', 'harnessTools'],
  apply: setup,
} satisfies Plugin.Object;
