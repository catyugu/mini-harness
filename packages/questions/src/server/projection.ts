import { defineProjection } from '@mini-harness/sessions/projection';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { transcriptMessage } from '@mini-harness/conversation/transcript';
import { toolRecord } from '@mini-harness/conversation/tool-journal';
import { recordIn, type SessionEntry } from '@mini-harness/sessions/log-api';
import { sessionEvent, type RunInfo } from '@mini-harness/conversation/api';
import type { NativeAssistantMessage, ToolCallPart } from '@mini-harness/llm/api';
import { callKey, type QuestionBatch, toolName } from '../shared/questions.ts';
import { readQuestions } from '../shared/schema.ts';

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
  if (input?.message.role === 'assistant')
    return input.message.content.some(isQuestionCall) ? input : undefined;
  if (input?.message.role === 'toolResult') return input.message.toolName === toolName ? input : undefined;

  // Use the tool's execution state, independent of model-visible result transformations.
  const journal = toolRecord(entry);
  if (journal?.type === 'execution' && journal.result.toolName === toolName)
    return { runId: journal.runId, message: journal.result };
}

interface ProjectedQuestion {
  batch: QuestionBatch;
  finished?: boolean;
}

const questions = defineProjection({
  source: 'branch',
  initial: () => new Map<string, ProjectedQuestion>(),
  apply(batches, entry) {
    const event = sessionEvent(entry);
    const answer = questionAnswer(entry);
    if (event?.namespace === 'questions' || answer) {
      const key = answer ? callKey(answer) : event!.key;
      const value = batches.get(key);
      if (value) value.batch = { ...value.batch, state: 'answered', reply: answer?.reply ?? event!.text };
      return;
    }
    const record = questionRecord(entry);
    if (!record) return;
    const { message, runId } = record;
    if (message.role === 'assistant') {
      for (const part of message.content) {
        if (!isQuestionCall(part)) continue;
        const questions = readQuestions(part.arguments);
        if (!questions) continue;
        const call = { runId, callId: part.id, questions };
        batches.set(callKey(call), { batch: { ...call, state: 'closed' } });
      }
    } else if (message.role === 'toolResult') {
      const value = batches.get(callKey({ runId, callId: message.toolCallId }));
      if (value) value.finished = message.state === 'finished';
    }
  },
  view: (batches) => batches,
});

export function projectQuestions(
  log: SessionLogReader,
  runs: readonly RunInfo[],
  activeRun: string | undefined,
  deadlineFor: (key: string) => number | undefined,
) {
  const settlements = new Map(runs.map(({ id, state }) => [id, state]));
  return [...questions(log)].map(([key, { batch, finished }]): QuestionBatch => {
    if (batch.state === 'answered') return batch;
    const { runId } = batch;
    if (finished !== undefined)
      return {
        ...batch,
        state: finished && (settlements.has(runId) || activeRun === runId) ? 'pending' : 'closed',
      };
    const deadline = activeRun === runId ? deadlineFor(key) : undefined;
    if (deadline !== undefined) return { ...batch, state: 'waiting', deadline };
    return { ...batch, state: settlements.get(runId) === 'interrupted' ? 'pending' : 'closed' };
  });
}
