import type { Context } from 'mini-harness/cordis';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { AgentEvent } from '@mini-harness/agent/api';
import type { ModelFailure } from '@mini-harness/llm/request';
import type { RecordPresentation, RecordPublisher } from '@mini-harness/sessions/display-record';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import type { InputSource, PreparedMessage } from '@mini-harness/input/message';
import type {
  NativeUserMessage,
  NativeToolMessage,
  NativeMessage,
  ModelRequestSnapshot,
  ModelBinding,
  ToolCallPart,
} from '@mini-harness/llm/api';

import type { ToolTurn } from '@mini-harness/tools/execution';
import type { MessageMode } from './shared/stream.ts';

export interface StepContext extends ToolTurn {
  readonly sessionId: string;
  readonly cwd?: string;
}

import type { Transform } from './transforms.ts';

type MessageProjection = Transform<NativeMessage[], StepContext>;

export interface RequestPreparation extends StepContext {
  readonly taskId: string;
  readonly context: Context;
  readonly binding: ModelBinding;
  /** Project conversation messages for this turn's selected model. */
  projectMessages(messages: NativeMessage[], signal: AbortSignal): Promise<NativeMessage[]>;
}

interface RequestRecovery extends RequestPreparation {
  readonly failure: ModelFailure;
}

type ModelRetryHandler = (
  failure: ModelFailure & { readonly sessionId: string },
) => number | undefined | Promise<number | undefined>;

export interface InputContext {
  readonly sessionId: string;
  readonly cwd?: string;
  readonly model: Readonly<ModelChoice>;
  readonly source: InputSource;
  readonly original: PreparedMessage;
  readonly signal: AbortSignal;
}

type InputPreparation = Transform<
  NativeUserMessage['content'],
  InputContext,
  NativeUserMessage['content'] | { rejection: string }
>;

interface ToolResultContext extends StepContext {
  readonly callId: string;
  readonly tool: string;
}

type ToolResultTransform = Transform<NativeToolMessage['content'], ToolResultContext>;

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

export type ToolActivity =
  | { type: 'progress'; call: ToolCallPart; content?: NativeToolMessage['content'] }
  | { type: 'output'; callId: string; text: string; channel: string };

declare module 'mini-harness/cordis' {
  interface Events {
    /** Synchronous observer; presentations belong to the committed assistant message. */
    'runs/agent-event'(event: AgentEvent, sink: RecordPublisher): readonly RecordPresentation[] | void;
    'runs/tool-result': ToolResultTransform;
    /** Observe foreground progress for the current model turn. */
    'runs/tool-activity'(
      this: Context,
      source: Readonly<{ sessionId: string; runId: string }>,
      activity: ToolActivity,
      records: RecordPublisher,
    ): void;
    'conversation/tool-projection'(projection: ToolProjection): NativeToolMessage['content'] | undefined;
    'runs/prepare-input': InputPreparation;
    /** Repeatable message projection, including ephemeral message contributions. */
    'runs/project-messages': MessageProjection;
    /** Prepare the final request once per logical turn. */
    'runs/prepare-request': Transform<ModelRequestSnapshot, RequestPreparation>;
    /** Repair the actual last attempt's prepared request, or return undefined to decline. */
    'runs/recover-request': Transform<ModelRequestSnapshot, RequestRecovery>;
    'runs/model-retry': ModelRetryHandler;
    /** Select the default mode of a user submission without an explicit mode. */
    'runs/default-message-mode'(this: Context): MessageMode | undefined;
  }
}

/** Dispatch the same scoped retry policy for every model execution. */
export function modelRetry(ctx: Context, sessionId: string) {
  return async (failure: ModelFailure) => {
    const { signal, ...input } = failure;
    for (const { context, callback } of ctx.events.listeners('runs/model-retry', scopeTarget(ctx))) {
      const retry = await context.fiber.run((signal) => callback({ ...input, sessionId, signal }), signal);
      if (retry !== undefined) return retry;
    }
  };
}
