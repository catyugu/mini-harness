import { isUserRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import { storedMessage, toolRecord } from '@mini-harness/conversation-execution/tool-journal';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunInfo, QueueEntry } from '@mini-harness/conversation-execution/api';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import { callKey, type QuestionBatch, toolName } from '../shared/questions.ts';
import { readQuestions } from './schema.ts';

export const replyOwner = 'questions';

export function projectQuestions(
  log: SessionLogReader,
  deadlineFor: (key: string) => number | undefined,
  runs: readonly RunInfo[],
  activeRun: string | undefined,
  queue: readonly QueueEntry[],
) {
  const branch = log.branch();
  const results = new Map<string, NativeToolMessage>();
  const calls = new Map<string, Pick<QuestionBatch, 'runId' | 'callId' | 'questions'>>();
  for (const entry of branch) {
    // A tool may have finished before a model-side result transform or a crash.
    const journal = toolRecord(entry);
    const stored =
      journal?.type === 'execution'
        ? { runId: journal.runId, message: journal.result }
        : storedMessage(log, entry, true);
    if (!stored) continue;
    const { message, runId } = stored;
    if (message.role === 'assistant') {
      for (const call of message.content) {
        if (call.type !== 'toolCall' || call.name !== toolName || call.argumentsError) continue;
        const questions = readQuestions(call.arguments);
        if (!questions) continue;
        const batch = { runId, callId: call.id, questions };
        calls.set(callKey(batch), batch);
      }
    } else if (message.role === 'toolResult' && message.toolName === toolName) {
      results.set(callKey({ runId, callId: message.toolCallId }), message);
    }
  }
  if (!calls.size) return [];
  const replies = new Map<string, string>();
  for (const entry of log.entries()) {
    const input = transcriptMessage(entry);
    if (!isUserRecord(input)) continue;
    const reference = input.origin.contribution;
    if (reference?.plugin === replyOwner && calls.has(reference.key))
      replies.set(reference.key, input.presentation.userText);
  }
  const queued = new Set(
    queue.flatMap(({ state, origin }) =>
      state === 'pending' && origin.contribution?.plugin === replyOwner ? [origin.contribution.key] : [],
    ),
  );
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
    if (queued.has(key)) return { ...call, state: 'queued' };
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
