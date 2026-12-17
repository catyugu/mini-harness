import { defineProjection } from '@mini-harness/session-projection';
import type { SessionLogReader } from '@mini-harness/session-log';
import { transcriptMessage } from '@mini-harness/session-transcript';
import { toolExecution } from '@mini-harness/tool-journal';
import { sessionEvent } from '@mini-harness/session-event';
import { type RunInfo } from '@mini-harness/conversation-stream';
import { recordIn, type SessionEntry } from '@mini-harness/session-log';
import type { NativeAssistantMessage, ToolCallPart } from '@mini-harness/llm';
import type { QuestionBatch } from '../shared/endpoints.ts';
import { callKey, toolName, readQuestions } from '../shared/schema.ts';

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

export function questionRecord(entry: SessionEntry) {
  const input = transcriptMessage(entry);
  if (input?.message.role === 'assistant' && input.message.content.some(isQuestionCall))
    return { runId: input.runId, message: input.message };
  const execution = toolExecution(entry);
  if (execution?.fact.toolName === toolName) return execution;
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
    const { runId } = record;
    if ('message' in record && record.message) {
      for (const part of record.message.content) {
        if (!isQuestionCall(part)) continue;
        const questions = readQuestions(part.arguments);
        if (!questions) continue;
        const call = { runId, callId: part.id, questions };
        batches.set(callKey(call), { batch: { ...call, state: 'closed' } });
      }
    } else if ('fact' in record && record.fact) {
      const value = batches.get(callKey({ runId, callId: record.fact.toolCallId }));
      if (value) value.finished = record.fact.state === 'finished';
    }
  },
  view: (batches) => batches,
});

export function projectQuestions(
  log: SessionLogReader,
  runs: () => readonly RunInfo[],
  activeRun: string | undefined,
  deadlineFor: (key: string) => number | undefined,
) {
  const batches = questions(log);
  if (!batches.size) return [];
  const settlements = new Map(runs().map(({ id, state }) => [id, state]));
  return [...batches].map(([key, { batch, finished }]): QuestionBatch => {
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
