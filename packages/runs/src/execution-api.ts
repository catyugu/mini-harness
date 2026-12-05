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
  images: ImagePart[];
  original: PreparedMessage;
  origin: MessageOrigin;
  mode: MessageMode;
}

export interface InboxItem extends PreparedInput {
  id: string;
}

type PrepareDelivery = (item: InboxItem) => Promise<{
  content: NativeUserMessage['content'];
  selection?: ResolvedModelOptions;
}>;

export interface RunInbox {
  hasValid(mode: MessageMode, validate: (item: InboxItem) => unknown): boolean;
  /** Use the prepared input directly, or transform its model-visible content. */
  deliver(
    modes: readonly MessageMode[],
    signal: AbortSignal,
    prepare?: PrepareDelivery,
    requireInput?: boolean,
  ): Promise<InboxItem | undefined>;
}

export interface RunExecutionInput {
  signal: AbortSignal;
  id: string;
  waitFor: TaskContext['waitFor'];
  inbox: RunInbox;
  revision?: {
    input: PreparedInput;
    parentId: string | null;
    commit(content?: NativeUserMessage['content'], selection?: ResolvedModelOptions): void;
  };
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
