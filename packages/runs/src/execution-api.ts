import type { Context } from 'mini-harness/cordis';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { ImagePart, ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { MessageMode } from './shared/queue.ts';
import type { NativeAssistantMessage, NativeToolMessage, NativeUserMessage } from '@mini-harness/llm/api';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import type { RunStreamEvent } from './shared/stream.ts';

export interface PreparedInput extends ModelOptions {
  text: string;
  images: readonly ImagePart[];
  original: PreparedMessage;
  origin: MessageOrigin;
  mode?: MessageMode;
}

export interface InboxItem extends PreparedInput {
  id: string;
  mode: MessageMode;
}

type PrepareDelivery = (item: PreparedInput) => Promise<{
  content: NativeUserMessage['content'];
  selection?: ResolvedModelOptions;
}>;

export interface RunExecutionInput {
  task: TaskContext;
  /** Defined only while starting a revision. Null denotes the start of the branch. */
  revisionParentId?: string | null;
  hasSteering(validate: (item: PreparedInput) => unknown): boolean;
  /** Deliver an uncommitted revision first, otherwise select a pending message in mode order. */
  deliver(
    modes: readonly MessageMode[],
    prepare?: PrepareDelivery,
    requireInput?: boolean,
  ): Promise<PreparedInput | undefined>;
  assistant(message: NativeAssistantMessage, displays?: readonly RecordPresentation[]): void;
  toolResult(message: NativeToolMessage, executionId?: string): void;
  emit(event: RunStreamEvent): void;
}

export interface RunExecution {
  readonly provider: Context;
  execute(ctx: Context, session: SessionRecord, input: RunExecutionInput): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessRunExecution: RunExecution;
  }
}
