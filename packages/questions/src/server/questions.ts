import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/conversation-execution/api';
import type { SessionChange } from '@mini-harness/sessions/records';
import type {} from '@mini-harness/transport/routes';
import { DomainError } from '@mini-harness/platform/errors';
import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import { callKey, type QuestionsSnapshot, toolName } from '../shared/questions.ts';
import { parameters, readAnswers, validQuestion, type Answer, type Question } from '../shared/schema.ts';
import { projectQuestions, questionRecord, replyOwner } from './projection.ts';

const pendingResult = JSON.stringify({
  status: 'pending',
  message: 'The user may answer later. Continue independent work while waiting.',
});

const result = (status: 'pending' | 'answered', text: string): ToolResult => ({
  state: 'finished',
  details: { status },
  content: [{ type: 'text', text }],
});

function formatReply(questions: Question[], answers: Answer[]) {
  const items = questions.map(({ text, options }, index) => {
    const answer = answers[index];
    if (!answer) return text + '\nSkipped';
    const selected = answer.options.map((index) => '- ' + options[index].label);
    if (answer.custom) selected.push('- ' + answer.custom);
    return [text, ...selected].join('\n');
  });
  return 'Answers to your questions\n\n' + items.join('\n\n');
}

export function setupQuestions(ctx: Context) {
  ctx.on('internal/update', () => {});
  const {
    harnessSessions: sessions,
    harnessConversationExecution: execution,
    harnessChanges: changes,
    harnessRoutes: routes,
  } = ctx;
  const changed = (id: string) => changes.invalidate('questions', id);
  ctx.effect(() => changes.register('questions'));
  ctx.on('conversation/input-restriction-changed', changed);
  ctx.on('runs/ended', ({ sessionId, state }) => {
    if (state === 'interrupted') changed(sessionId);
  });
  ctx.effect(() => {
    const onChange = (event: Event) => {
      const { id, commit, deleted } = (event as CustomEvent<SessionChange>).detail;
      if (deleted) changed(id);
      if (!commit || commit.previousLeafId === commit.leafId) return;
      const { entry, previousLeafId } = commit;
      if (entry.type === 'branch-selection' || entry.parentId !== previousLeafId || questionRecord(entry))
        changed(id);
    };
    sessions.events.addEventListener('change', onChange);
    return () => sessions.events.removeEventListener('change', onChange);
  });
  const waiting = new Map<string, { id: string; deadline: number; finish(reply?: string): void }>();
  ctx.on(
    'conversation/waiting-for-user',
    (id) => [...waiting.values()].some((wait) => wait.id === id) || undefined,
  );
  ctx.on('conversation/inbox-changed', (id) => {
    if (batches(id).some(({ state }) => state === 'pending' || state === 'queued')) changed(id);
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
        else resolve(reply === undefined ? result('pending', pendingResult) : result('answered', reply));
        notify();
      };
      const abort = () => finish();
      const timer = setTimeout(abort, deadline - Date.now());
      signal.addEventListener('abort', abort, { once: true });
      waiting.set(key, { id, deadline, finish });
      notify();
    });
  }

  ctx.effect(() =>
    ctx.harnessTools.register({
      name: toolName,
      visible: (id) => sessions.get(id)?.ownerId === null,
      resolve: (id) =>
        defineTool({
          name: toolName,
          label: 'Ask user',
          description:
            'Ask the user a batch of multiple-choice questions with recommended options. A pending result means the user may answer in a later message.',
          parameters,
          tags: ['readOnly'],
          async execute(args, { callId, executionId, signal }) {
            if (!args.questions.every(validQuestion))
              throw new DomainError('invalid_input', 'Invalid question text or recommended options');
            if (!executionId || execution.currentRun(id)?.id !== executionId)
              throw new DomainError('conflict', 'Questions require a live conversation Run');
            return wait(id, callKey({ runId: executionId, callId }), signal);
          },
        }),
    }),
  );

  function batches(id: string) {
    return sessions.inspectLog(id, (log) =>
      projectQuestions(
        log.branch(),
        execution.queue(id),
        execution.settlements(id),
        execution.currentRun(id)?.id,
        (key) => waiting.get(key)?.deadline,
      ),
    );
  }

  function answer(id: string, input: unknown) {
    sessions.assertAvailable(id);
    const restriction = execution.inputRestriction(id);
    if (restriction) throw new DomainError('conflict', restriction);
    const { runId, callId, answers } = (input ?? {}) as Record<string, unknown>;
    if (typeof runId !== 'string' || typeof callId !== 'string')
      throw new DomainError('invalid_input', 'Choose a question to answer');
    const key = callKey({ runId, callId });
    const batch = batches(id).find((batch) => callKey(batch) === key);
    if (batch?.state !== 'pending' && batch?.state !== 'waiting')
      throw new DomainError('conflict', 'This question is no longer available to answer');
    const selections = readAnswers(batch.questions, answers);
    if (!selections) throw new DomainError('invalid_input', 'Provide one valid answer or skip each question');
    const reply = formatReply(batch.questions, selections);
    if (batch.state === 'waiting') {
      const current = waiting.get(key)!;
      if (Date.now() >= current.deadline) {
        current.finish();
        throw new DomainError('conflict', 'The wait ended. Submit again to send your answer to the Inbox.');
      }
      current.finish(reply);
      return;
    }
    // The Inbox append is synchronous. It reserves the reply before another submission can run.
    execution.send(id, {
      message: reply,
      mode: 'steer',
      origin: { source: 'user', contribution: { plugin: replyOwner, key } },
    });
  }

  ctx.effect(() =>
    routes.register('GET', '/api/sessions/:id/questions', ({ params: { id } }): QuestionsSnapshot => {
      sessions.assertAvailable(id);
      return {
        batches: batches(id),
        blocked: Boolean(execution.inputRestriction(id)),
        time: Date.now(),
      };
    }),
  );
  ctx.effect(() =>
    routes.register('POST', '/api/sessions/:id/questions', async ({ params: { id }, body }) => {
      answer(id, await body());
      return { ok: true };
    }),
  );
}
