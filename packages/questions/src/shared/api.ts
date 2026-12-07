import type { SessionOrigin } from '@mini-harness/sessions/identity';

export interface QuestionOption {
  readonly label: string;
  readonly description?: string;
}

export interface Question {
  readonly id: string;
  readonly text: string;
  readonly selection: 'single' | 'multiple';
  readonly options: readonly QuestionOption[];
}

export type Answer =
  | { readonly questionId: string; readonly selection: readonly number[]; readonly text: string }
  | { readonly questionId: string; readonly skipped: true };

export const closeReasons = [
  'declined',
  'timeout',
  'model',
  'cancelled',
  'interrupted',
  'branch_changed',
  'plugin_disabled',
] as const;
export type CloseReason = (typeof closeReasons)[number];

export interface OpenQuestion {
  readonly presentation: string;
  readonly origin: SessionOrigin;
  readonly questions: readonly Question[];
  /** Lifetime in seconds. */
  readonly timeout: number;
  /** JSON saved with the opening event for the producer's own recovery. */
  readonly metadata?: unknown;
}

export interface OpenedQuestion extends Omit<OpenQuestion, 'presentation' | 'timeout'> {
  readonly requestId: string;
  readonly producer: string;
  readonly expiresAt: number;
}

export type QuestionEnd =
  | { readonly type: 'question.answered'; readonly requestId: string; readonly answers: readonly Answer[] }
  | { readonly type: 'question.closed'; readonly requestId: string; readonly reason: CloseReason };

export type QuestionEvent = (OpenedQuestion & { readonly type: 'question.opened' }) | QuestionEnd;

export type QuestionRequest = OpenedQuestion & {
  readonly presentation: string;
  readonly end?: QuestionEnd;
};

export interface Questions {
  open(input: OpenQuestion): QuestionRequest;
  answer(sessionId: string, requestId: string, answers: readonly Answer[]): QuestionEnd;
  close(sessionId: string, requestId: string, reason: CloseReason): QuestionEnd;
  get(sessionId: string, requestId: string): QuestionRequest | undefined;
  list(sessionId: string): readonly QuestionRequest[];
  wait(sessionId: string, requestId: string, signal: AbortSignal): Promise<QuestionEnd>;
  subscribe(listener: (event: QuestionEvent, request: QuestionRequest) => void): () => void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessQuestions: Questions;
  }
}
