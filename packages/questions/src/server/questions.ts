import type { SessionHistoryPosition } from '@mini-harness/sessions';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { questionRemote } from '../shared/endpoints.ts';
import type { InputOf } from '@mini-harness/transport/endpoint';
import type { Context, Plugin } from '@mini-harness/cordis';
import { sessionEvent } from '@mini-harness/conversation';
import type { RoutePort } from '@mini-harness/transport';
import { DomainError } from '@mini-harness/platform/errors';
import { defineTool, type ToolResult } from '@mini-harness/tools';
import { defineConfig } from '@mini-harness/platform/config';
import type { QuestionsSnapshot } from '../shared/endpoints.ts';
import {
  ConfigSchema,
  callKey,
  toolName,
  parameters,
  readAnswers,
  validQuestion,
  type Answer,
  type Question,
} from '../shared/schema.ts';
import {
  answerNamespace,
  projectQuestions,
  questionAnswer,
  questionRecord,
  type QuestionAnswer,
} from './projection.ts';

const pendingResult = 'Pending. The user may answer later. Continue independent work while waiting.';

const result = (text: string): ToolResult => ({
  state: 'finished',
  content: [{ type: 'text', text }],
});

function formatReply(questions: Question[], answers: Answer[]) {
  const items = questions.map(({ text, options }, index) => {
    const answer = answers[index];
    if (!answer) return text + '\nSkipped';
    const selected = answer.options.map((index) => {
      const option = options[index];
      if (!option) throw new Error('Invalid answer option');
      return '- ' + option.label;
    });
    if (answer.custom) selected.push('- ' + answer.custom);
    return [text, ...selected].join('\n');
  });
  return 'Answers to your questions\n\n' + items.join('\n\n');
}

function setupQuestions(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/questions/frontend/browser');
  ctx.on('internal/update', () => {});
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessSessions: sessions, harnessConversation: execution, harnessChanges: changes } = ctx;
  const changed = (id: string) => changes.invalidate('questions', id);
  changes.register('questions');
  ctx.on('conversation/input-restriction-changed', changed);
  ctx.on('runs/ended', ({ sessionId, state }) => {
    if (state === 'interrupted') changed(sessionId);
  });
  ctx.on('session/membership-changed', (id) => {
    if (!sessions.get(id)) changed(id);
  });
  ctx.on('session/changed', ({ id, commit }) => {
    if (!commit || commit.previousLeafId === commit.leafId) return;
    const { entry, previousLeafId } = commit;
    if (
      entry.type === 'branch-selection' ||
      entry.parentId !== previousLeafId ||
      questionAnswer(entry) ||
      sessionEvent(entry)?.namespace === 'questions' ||
      questionRecord(entry)
    )
      changed(id);
  });
  const waiting = new Map<string, { id: string; deadline: number; finish(reply?: string): void }>();
  const idle = new WeakMap<SessionHistoryPosition, { sequence: number; pending: boolean }>();
  const deadlineFor = (key: string) => waiting.get(key)?.deadline;
  ctx.on('conversation/waiting-for-user', (id, index, settlements) => {
    if (!index) return;
    const { position } = index;
    const active = execution.currentRun(id)?.id;
    const known = !active && idle.get(position);
    if (known && known.sequence === position.sequence) return known.pending || undefined;
    const pending = projectQuestions(index.history(), settlements(), active, deadlineFor).some(
      ({ state }) => state === 'waiting' || state === 'pending',
    );
    if (!active) idle.set(position, { sequence: position.sequence, pending });
    return pending || undefined;
  });

  function wait(id: string, key: string, signal: AbortSignal): Promise<ToolResult> {
    signal.throwIfAborted();
    if (waiting.has(key)) throw new DomainError('conflict', 'This question is already waiting');
    const { waitSeconds } = ctx.fiber.effectiveConfig as { waitSeconds: number };
    const deadline = Date.now() + waitSeconds * 1000;
    const notify = () => {
      ctx.emit('conversation/waiting-for-user-changed', id);
      changed(id);
    };
    return new Promise((resolve, reject) => {
      const finish = (reply?: string) => {
        waiting.delete(key);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (signal.aborted) reject(signal.reason);
        else resolve(result(reply ?? pendingResult));
        notify();
      };
      const abort = () => finish();
      const timer = setTimeout(abort, deadline - Date.now());
      signal.addEventListener('abort', abort, { once: true });
      waiting.set(key, { id, deadline, finish });
      notify();
    });
  }

  ctx.harnessTools.register({
    name: toolName,
    visible: (id) => sessions.get(id)?.ownerId === null,
    resolve: (id) =>
      defineTool({
        name: toolName,
        access: 'always',
        label: 'Ask user',
        description:
          'Ask the user a batch of multiple-choice questions with recommended options. A pending result means the user may answer in a later message.',
        parameters,
        async execute(args, { callId, executionId, signal }) {
          if (!args.questions.every(validQuestion))
            throw new DomainError('invalid_input', 'Invalid question text or recommended options');
          if (!executionId || execution.currentRun(id)?.id !== executionId)
            throw new DomainError('conflict', 'Questions require a live conversation Run');
          return wait(id, callKey({ runId: executionId, callId }), signal);
        },
      }),
  });

  function batches(id: string) {
    return sessions.inspectLog(id, (log) =>
      projectQuestions(log, execution.settlements(id), execution.currentRun(id)?.id, deadlineFor),
    );
  }

  function answer(id: string, input: Omit<InputOf<typeof questionRemote.endpoints.answer>, 'id'>) {
    sessions.assertAvailable(id);
    const restriction = execution.inputRestriction(id);
    if (restriction) throw new DomainError('conflict', restriction);
    const { runId, callId, answers } = input;
    const key = callKey({ runId, callId });
    const batch = batches(id).find((batch) => callKey(batch) === key);
    if (batch?.state !== 'pending' && batch?.state !== 'waiting')
      throw new DomainError('conflict', 'This question is no longer available to answer');
    const selections = readAnswers(batch.questions, answers);
    if (!selections) throw new DomainError('invalid_input', 'Provide one valid answer or skip each question');
    const closed = selections.every((answer) => !answer);
    const title = closed ? 'Question closed' : 'Question answered';
    const reply =
      (closed ? 'Questions closed without an answer.\n\n' : '') + formatReply(batch.questions, selections);
    if (batch.state === 'waiting') {
      const current = waiting.get(key)!;
      if (Date.now() >= current.deadline) {
        current.finish();
        execution.postEvent(id, { namespace: 'questions', key, title, text: reply });
        return;
      }
      const data: QuestionAnswer = { runId, callId, reply };
      sessions.log(id).append({ type: 'plugin-record', namespace: answerNamespace, data });
      current.finish(reply);
      return;
    }
    execution.postEvent(id, { namespace: 'questions', key, title, text: reply });
  }

  routes.expose(questionRemote, {
    read({ id }): QuestionsSnapshot {
      sessions.assertAvailable(id);
      return {
        batches: batches(id),
        blocked: Boolean(execution.inputRestriction(id)),
        time: Date.now(),
      };
    },
    answer({ id, ...input }) {
      answer(id, input);
      return { ok: true as const };
    },
  });
}

export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessSessions', 'harnessConversation', 'harnessTools', 'harnessRoutes', 'harnessChanges'],
  apply: setupQuestions,
} satisfies Plugin.Object;
