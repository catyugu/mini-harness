import type { ModelChoice, ModelSelection } from '@mini-harness/llm/vocabulary';
import type { InputSource } from './shared/message.ts';
export * from './shared/message.ts';

/** An input successfully committed to conversation history. */
export interface AcceptedInput {
  sessionId: string;
  inputEntryId: string;
  source: InputSource;
  requestedModel?: ModelSelection;
  model?: ModelChoice;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'runs/input-accepted'(input: AcceptedInput): void | Promise<void>;
  }
}
