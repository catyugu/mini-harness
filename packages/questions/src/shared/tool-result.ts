import type { QuestionEnd } from './api.ts';

export interface QuestionCall {
  runId: string;
  mode: 'blocking' | 'non_blocking';
}

export function questionCall(value: unknown): QuestionCall | undefined {
  if (!value || typeof value !== 'object') return;
  const { runId, mode } = value as Partial<QuestionCall>;
  if (
    typeof runId === 'string' &&
    (mode === 'blocking' || mode === 'non_blocking')
  )
    return { runId, mode };
}

export function questionResult(end: QuestionEnd) {
  return end.type === 'question.answered'
    ? { requestId: end.requestId, status: 'answered', answers: end.answers }
    : { requestId: end.requestId, status: 'closed', reason: end.reason };
}
