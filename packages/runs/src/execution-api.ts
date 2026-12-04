import type { Context } from 'mini-harness/cordis';
import type { ImageInput, MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { ModelChoice, ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { MessageMode } from './shared/queue.ts';
import type { NativeAssistantMessage, NativeToolMessage, NativeUserMessage } from '@mini-harness/llm/api';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import type { RunStreamEvent } from './shared/stream.ts';
export { displayMessage } from '@mini-harness/sessions/projection';
export { projectTranscript } from './transcript.ts';

export interface InboxItem {
  id: string;
  mode: MessageMode;
  origin?: MessageOrigin;
  resume?: true;
  text: string;
  images: ImageInput[];
  input?: PreparedMessage;
  model?: ModelSelection;
  thinkingLevel?: ThinkingLevel | null;
}

export interface PreparedRunInput {
  content: NativeUserMessage['content'];
  presentation: PreparedMessage;
  selection: { model: ModelChoice; thinkingLevel?: ThinkingLevel };
}

export interface RunInbox {
  hasValid(mode: MessageMode, validate: (item: InboxItem) => unknown): boolean;
  /** Prepare and durably acknowledge the next input. No acknowledgement is needed from the strategy. */
  deliver(
    modes: readonly MessageMode[],
    signal: AbortSignal,
    prepare: (item: InboxItem) => Promise<PreparedRunInput>,
    requireInput?: boolean,
  ): Promise<InboxItem | undefined>;
}

export type RevisionInput = Pick<InboxItem, 'text' | 'images' | 'input' | 'model' | 'thinkingLevel'> & {
  parentId: string | null;
  expectedLeafId: string | null;
};

export interface RunExecutionInput {
  signal: AbortSignal;
  task: TaskContext;
  inbox: RunInbox;
  revision?: RevisionInput & { commit(prepared: PreparedRunInput): void };
  assistant(message: NativeAssistantMessage, displays?: readonly RecordPresentation[]): void;
  toolResult(message: NativeToolMessage, args: unknown, executionId?: string): void;
  emit(event: Exclude<RunStreamEvent, { type: 'user' | 'assistant-end' | 'tool-end' | 'complete' }>): void;
}

export interface RunExecution {
  execute(ctx: Context, session: SessionRecord, input: RunExecutionInput): Promise<string>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
  }
}
