import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/conversation-execution/api';
import type { SessionHistoryPosition } from '@mini-harness/sessions/records';
import { DomainError } from '@mini-harness/platform/errors';
import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import {
  callKey,
  type Answer,
  type Question,
  type QuestionsSnapshot,
  toolName,
} from '../shared/questions.ts';
import { parameters, readAnswers, readQuestions } from './schema.ts';
import { projectQuestions, QuestionHistory, queuedReplies, replyOwner } from './projection.ts';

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

interface Wait {
  deadline: number;
  answer(reply: string): void;
  expire(): void;
}

export function setupQuestions(ctx: Context, waitSeconds: () => number, changed: (id: string) => void) {
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const waiting = new Map<string, Map<string, Wait>>();
  const histories = new WeakMap<SessionHistoryPosition, QuestionHistory>();
  ctx.on('conversation/waiting-for-user', (id) => waiting.has(id) || undefined);
  ctx.on('conversation/inbox-changed', (id) => {
    const position = sessions.historyPosition(id);
    const history = position && histories.get(position);
    if (!history) {
      changed(id);
      return;
    }
    const previous = history.queued;
    if (!previous) return;
    const queued = queuedReplies(execution.queue(id));
    history.queued = queued;
    if (queued.size !== previous.size || [...queued].some((key) => !previous.has(key))) changed(id);
  });

  function wait(id: string, key: string, signal: AbortSignal): Promise<ToolResult> {
    signal.throwIfAborted();
    const deadline = Date.now() + waitSeconds() * 1000;
    return new Promise((resolve, reject) => {
      let active = waiting.get(id);
      if (!active) waiting.set(id, (active = new Map()));
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        active.delete(key);
        if (!active.size) waiting.delete(id);
        ctx.emit('conversation/waiting-for-user-changed', id);
      };
      const abort = () => {
        cleanup();
        reject(signal.reason);
        changed(id);
      };
      const expire = () => {
        cleanup();
        resolve(result('pending', pendingResult));
      };
      const timer = setTimeout(expire, deadline - Date.now());
      signal.addEventListener('abort', abort, { once: true });
      active.set(key, {
        deadline,
        expire,
        answer(reply) {
          cleanup();
          resolve(result('answered', reply));
        },
      });
      ctx.emit('conversation/waiting-for-user-changed', id);
      changed(id);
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
            const questions = readQuestions(args);
            if (!questions)
              throw new DomainError('invalid_input', 'Invalid question text or recommended options');
            if (!executionId || execution.currentRun(id)?.id !== executionId)
              throw new DomainError('conflict', 'Questions require a live conversation Run');
            const key = callKey({ runId: executionId, callId });
            if (waiting.get(id)?.has(key))
              throw new DomainError('conflict', 'This question is already waiting');
            return wait(id, key, signal);
          },
        }),
    }),
  );

  function selectedHistory(id: string) {
    const position = sessions.historyPosition(id);
    if (!position) return;
    let history = histories.get(position);
    if (!history) {
      history = new QuestionHistory();
      histories.set(position, history);
    }
    if (history.leafId !== position.leafId) sessions.inspectLog(id, (log) => history.sync(log));
    return history;
  }

  function read(id: string): QuestionsSnapshot {
    sessions.assertAvailable(id);
    const history = selectedHistory(id);
    let batches: QuestionsSnapshot['batches'] = [];
    if (history?.calls.size) {
      history.queued ??= queuedReplies(execution.queue(id));
      const active = waiting.get(id);
      batches = projectQuestions(
        history,
        (key) => active?.get(key)?.deadline,
        execution.settlements(id),
        execution.currentRun(id)?.id,
      );
    }
    return { blocked: Boolean(execution.inputRestriction(id)), time: Date.now(), batches };
  }

  function answer(id: string, input: unknown) {
    sessions.assertAvailable(id);
    const restriction = execution.inputRestriction(id);
    if (restriction) throw new DomainError('conflict', restriction);
    const { runId, callId, answers } = (input ?? {}) as Record<string, unknown>;
    if (typeof runId !== 'string' || typeof callId !== 'string')
      throw new DomainError('invalid_input', 'Choose a question to answer');
    const key = callKey({ runId, callId });
    const batch = read(id).batches.find((batch) => callKey(batch) === key);
    if (batch?.state !== 'pending' && batch?.state !== 'waiting')
      throw new DomainError('conflict', 'This question is no longer available to answer');
    const selections = readAnswers(batch.questions, answers);
    if (!selections) throw new DomainError('invalid_input', 'Provide one valid answer or skip each question');
    const reply = formatReply(batch.questions, selections);
    if (batch.state === 'waiting') {
      const current = waiting.get(id)!.get(key)!;
      if (Date.now() >= current.deadline) {
        current.expire();
        throw new DomainError('conflict', 'The wait ended. Submit again to send your answer to the Inbox.');
      }
      current.answer(reply);
      return;
    }
    // The Inbox append is synchronous. It reserves the reply before another submission can run.
    execution.send(id, {
      message: reply,
      mode: 'steer',
      origin: { source: 'user', contribution: { plugin: replyOwner, key } },
    });
  }

  return { read, answer };
}
