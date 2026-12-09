import { isUserRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import { toolRecord } from '@mini-harness/conversation-execution/tool-journal';
import { recordIn, type SessionEntry } from '@mini-harness/sessions/log-api';
import type { RunInfo, QueueEntry } from '@mini-harness/conversation-execution/api';
import type { NativeAssistantMessage, ToolCallPart } from '@mini-harness/llm/api';
import { callKey, type QuestionBatch, toolName } from '../shared/questions.ts';
import { readQuestions } from '../shared/schema.ts';

export const replyOwner = 'questions';
export const answerNamespace = 'questions/answer';

export interface QuestionAnswer {
  runId: string;
  callId: string;
  reply: string;
}

export function questionAnswer(entry: SessionEntry) {
  return recordIn<QuestionAnswer>(entry, answerNamespace)?.data;
}

function isQuestionCall(part: NativeAssistantMessage['content'][number]): part is ToolCallPart {
  return part.type === 'toolCall' && part.name === toolName && !part.argumentsError;
}

export function questionRecord(entry: SessionEntry): ReturnType<typeof transcriptMessage> {
  const input = transcriptMessage(entry);
  if (isUserRecord(input)) return input.origin.contribution?.plugin === replyOwner ? input : undefined;
  if (input?.message.role === 'assistant')
    return input.message.content.some(isQuestionCall) ? input : undefined;
  if (input?.message.role === 'toolResult') return input.message.toolName === toolName ? input : undefined;

  // Use the tool's execution state, independent of model-visible result transformations.
  const journal = toolRecord(entry);
  if (journal?.type === 'execution' && journal.result.toolName === toolName)
    return { runId: journal.runId, message: journal.result };
}

export function projectQuestions(
  branch: readonly SessionEntry[],
  queue: readonly QueueEntry[],
  runs: readonly RunInfo[],
  activeRun: string | undefined,
  deadlineFor: (key: string) => number | undefined,
) {
  const batches = new Map<string, QuestionBatch>();
  const settlements = new Map(runs.map(({ id, state }) => [id, state]));
  for (const entry of branch) {
    const answer = questionAnswer(entry);
    if (answer) {
      const key = callKey(answer);
      const batch = batches.get(key);
      if (batch) batches.set(key, { ...batch, state: 'answered', reply: answer.reply });
      continue;
    }
    const record = questionRecord(entry);
    if (!record) continue;
    const { message, runId } = record;
    if (message.role === 'assistant') {
      const state = settlements.get(runId) === 'interrupted' ? 'pending' : 'closed';
      for (const part of message.content) {
        if (!isQuestionCall(part)) continue;
        const questions = readQuestions(part.arguments);
        if (!questions) continue;
        const call = { runId, callId: part.id, questions };
        const key = callKey(call);
        const deadline = activeRun === runId ? deadlineFor(key) : undefined;
        batches.set(
          key,
          deadline === undefined ? { ...call, state } : { ...call, state: 'waiting', deadline },
        );
      }
    } else if (isUserRecord(record)) {
      const { key } = record.origin.contribution!;
      const batch = batches.get(key);
      if (batch) batches.set(key, { ...batch, state: 'answered', reply: record.presentation.userText });
    } else if (message.role === 'toolResult') {
      const key = callKey({ runId, callId: message.toolCallId });
      const batch = batches.get(key);
      if (!batch || batch.state === 'answered') continue;
      const pending = message.state === 'finished' && (settlements.has(runId) || activeRun === runId);
      batches.set(key, { ...batch, state: pending ? 'pending' : 'closed' });
    }
  }

  for (const { state, origin } of queue) {
    const { contribution } = origin;
    if (state !== 'pending' || contribution?.plugin !== replyOwner) continue;
    const batch = batches.get(contribution.key);
    if (batch?.state === 'pending') batches.set(contribution.key, { ...batch, state: 'queued' });
  }
  return [...batches.values()];
}
