import type { Context } from '@mini-harness/cordis';
import { rankScoped, scopeOf, scopeTarget, type ScopeKey } from '@mini-harness/scopes';
import type { ToolExecutionFact } from '@mini-harness/tools';
import type { AgentEvent } from '@mini-harness/agent';
import type { ModelFailure } from '@mini-harness/llm/request';
import type {
  RecordPresentation,
  RecordPublisher,
  SessionDisplayRecord,
} from '@mini-harness/sessions/display-record';
import type { ModelChoice } from '@mini-harness/llm';
import type { InputSource, PreparedMessage } from '@mini-harness/input';
import type {
  NativeUserMessage,
  NativeToolMessage,
  NativeMessage,
  ModelRequestSnapshot,
  ModelBinding,
  LlmRequest,
  ToolCallPart,
} from '@mini-harness/llm';

import type { MessageMode } from './shared/stream.ts';

export interface StepContext {
  readonly model: LlmRequest['model'];
  readonly turn: number;
  readonly signal: AbortSignal;
  readonly sessionId: string;
  readonly cwd: string;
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
  readonly cwd: string;
  readonly model: Readonly<ModelChoice>;
  readonly source: InputSource;
  readonly original: PreparedMessage;
  readonly signal: AbortSignal;
}

type InputPreparation = Transform<NativeUserMessage['content'], InputContext>;

interface ToolResultContext extends StepContext {
  readonly callId: string;
  readonly tool: string;
}

type ToolResultTransform = Transform<NativeToolMessage['content'], ToolResultContext>;

type ToolActivity =
  | { type: 'progress'; call: ToolCallPart; content?: NativeToolMessage['content'] }
  | { type: 'output'; callId: string; text: string; channel: string };

export type ToolPresentationActivity =
  | { type: 'live'; activity: ToolActivity; records: RecordPublisher }
  | { type: 'history'; fact: ToolExecutionFact; message: NativeToolMessage; arguments: unknown };

type ToolPresentationSource = Readonly<{ sessionId: string; runId: string }>;

/** One visible presentation provider per scope, for both live activity and replay. */
export function presentTool(
  ctx: Context,
  scope: ScopeKey | undefined,
  source: ToolPresentationSource,
  activity: ToolPresentationActivity,
) {
  const target = scopeTarget(ctx, scope);
  const selected = rankScoped(
    scope,
    ctx.events.listeners('conversation/tool-display', target).map((listener) => {
      const key = scopeOf(listener.context);
      return { ...listener, priority: 0, ...(key ? { scope: key } : {}) };
    }),
  )[0];
  if (!selected) return;
  try {
    const input =
      activity.type === 'live'
        ? { ...activity, activity: structuredClone(activity.activity) }
        : structuredClone(activity);
    return selected.callback.call(target, source, input);
  } catch (error) {
    selected.context.logger.warn('Tool presentation failed: %s', String(error));
  }
}

declare module '@mini-harness/cordis' {
  interface Events {
    /** Synchronous observer; presentations belong to the committed assistant message. */
    'runs/agent-event'(event: AgentEvent, sink: RecordPublisher): readonly RecordPresentation[] | void;
    'runs/tool-result': ToolResultTransform;
    /** Pure history projection or live record publication, selected by conversation scope. */
    'conversation/tool-display'(
      this: Context,
      source: ToolPresentationSource,
      activity: ToolPresentationActivity,
    ): SessionDisplayRecord | undefined | void;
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
