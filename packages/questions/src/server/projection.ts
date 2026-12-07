import { isUserRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import { toolRecord } from '@mini-harness/conversation-execution/tool-journal';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunInfo, QueueEntry } from '@mini-harness/conversation-execution/api';
import type { NativeAssistantMessage, NativeToolMessage, ToolCallPart } from '@mini-harness/llm/api';
import { callKey, type QuestionBatch, toolName } from '../shared/questions.ts';
import { readQuestions } from './schema.ts';

export const replyOwner = 'questions';

function isQuestionCall(part: NativeAssistantMessage['content'][number]): part is ToolCallPart {
  return part.type === 'toolCall' && part.name === toolName && !part.argumentsError;
}

function questionRecord(entry: SessionEntry) {
  const input = transcriptMessage(entry);
  if (isUserRecord(input)) return input.origin.contribution?.plugin === replyOwner ? input : undefined;
  if (input?.message.role === 'assistant')
    return input.message.content.some(isQuestionCall) ? input : undefined;
  if (input?.message.role === 'toolResult') return input.message.toolName === toolName ? input : undefined;

  // The execution already carries the raw outcome. Acceptance only changes the model-visible result.
  const journal = toolRecord(entry);
  if (journal?.type === 'execution' && journal.result.toolName === toolName)
    return { runId: journal.runId, message: journal.result };
}

export function affectsQuestions(entry: SessionEntry) {
  return questionRecord(entry) !== undefined;
}

type QuestionCall = Pick<QuestionBatch, 'runId' | 'callId' | 'questions'>;

export class QuestionHistory {
  leafId: string | null = null;
  readonly calls = new Map<string, QuestionCall>();
  readonly results = new Map<string, NativeToolMessage>();
  readonly replies = new Map<string, string>();
  queued?: ReadonlySet<string>;

  sync(log: SessionLogReader) {
    const suffix: SessionEntry[] = [];
    let id = log.leafId;
    while (id !== null && id !== this.leafId) {
      const entry = log.entry(id)!;
      suffix.push(entry);
      id = entry.parentId;
    }
    if (id !== this.leafId) {
      this.calls.clear();
      this.results.clear();
      this.replies.clear();
    }
    for (const entry of suffix.reverse()) this.remember(entry);
    this.leafId = log.leafId;
  }

  private remember(entry: SessionEntry) {
    const record = questionRecord(entry);
    if (!record) return;
    const { message, runId } = record;
    if (message.role === 'assistant') {
      for (const call of message.content) {
        if (!isQuestionCall(call)) continue;
        const questions = readQuestions(call.arguments);
        if (!questions) continue;
        const batch = { runId, callId: call.id, questions };
        this.calls.set(callKey(batch), batch);
      }
    } else if (message.role === 'toolResult') {
      this.results.set(callKey({ runId, callId: message.toolCallId }), message);
    } else if (isUserRecord(record) && record.origin.contribution) {
      this.replies.set(record.origin.contribution.key, record.presentation.userText);
    }
  }
}

export function queuedReplies(queue: readonly QueueEntry[]) {
  return new Set(
    queue.flatMap(({ state, origin }) =>
      state === 'pending' && origin.contribution?.plugin === replyOwner ? [origin.contribution.key] : [],
    ),
  );
}

export function projectQuestions(
  { calls, results, replies, queued }: QuestionHistory,
  deadlineFor: (key: string) => number | undefined,
  runs: readonly RunInfo[],
  activeRun: string | undefined,
) {
  const settlements = new Map(runs.map(({ id, state }) => [id, state]));
  return Array.from(calls, ([key, call]): QuestionBatch => {
    const reply = replies.get(key);
    if (reply !== undefined) return { ...call, state: 'answered', reply };
    const result = results.get(key);
    if (result?.state === 'finished' && result.details?.status === 'answered')
      return {
        ...call,
        state: 'answered',
        reply: result.content[0]?.type === 'text' ? result.content[0].text : '',
      };
    if (queued?.has(key)) return { ...call, state: 'queued' };
    const deadline = deadlineFor(key);
    if (deadline !== undefined) return { ...call, state: 'waiting', deadline };
    const settlement = settlements.get(call.runId);
    if (
      ((settlement || activeRun === call.runId) &&
        result?.state === 'finished' &&
        result.details?.status === 'pending') ||
      (!result && settlement === 'interrupted')
    )
      return { ...call, state: 'pending' };
    return { ...call, state: 'closed' };
  });
}
