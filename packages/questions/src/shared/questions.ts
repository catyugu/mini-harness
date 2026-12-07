import type { Question } from './schema.ts';

export const toolName = 'ask_user_question';

interface QuestionCall {
  runId: string;
  callId: string;
}

export const callKey = ({ runId, callId }: QuestionCall) => JSON.stringify([runId, callId]);

export type QuestionBatch = QuestionCall & {
  questions: Question[];
} & (
    | { state: 'waiting'; deadline: number }
    | { state: 'answered'; reply: string }
    | { state: 'pending' | 'queued' | 'closed' }
  );

export interface QuestionsSnapshot {
  blocked: boolean;
  time: number;
  batches: QuestionBatch[];
}

export const waitSeconds = { minimum: 1, maximum: 86400, default: 120 };
export const maxCustomLength = 2000;
