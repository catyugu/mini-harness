import type { QuestionEnd } from './api.ts';

export interface QuestionCall {
  runId: string;
  callId: string;
  mode: 'blocking' | 'non_blocking';
}

export function questionCall(value: unknown): QuestionCall | undefined {
  if (!value || typeof value !== 'object') return;
  const { runId, callId, mode } = value as Partial<QuestionCall>;
  if (
    typeof runId === 'string' &&
    typeof callId === 'string' &&
    (mode === 'blocking' || mode === 'non_blocking')
  )
    return { runId, callId, mode };
}

export function questionResult(end: QuestionEnd) {
  return end.type === 'question.answered'
    ? { requestId: end.requestId, status: 'answered', answers: end.answers }
    : { requestId: end.requestId, status: 'closed', reason: end.reason };
}
