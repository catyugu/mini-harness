import { ownedRecord, recordOwner } from './events.ts';
import { getTraceable, type Context } from '@mini-harness/cordis';
import { rankScoped, scopeOf, scopeTarget, type ScopeKey } from '@mini-harness/scopes';
import type { ToolExecutionFact } from '@mini-harness/tools';
import type { RecordPublisher, SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { ModelChoice } from '@mini-harness/llm';
import type { InputSource, PreparedMessage } from '@mini-harness/input';
import type {
  NativeUserMessage,
  NativeToolMessage,
  NativeMessage,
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
  | { type: 'history'; fact: ToolExecutionFact; message?: NativeToolMessage; arguments: unknown };

type ToolPresentationSource = Readonly<{ sessionId: string; runId: string }>;

/** One visible presentation provider per scope, for both live activity and replay. */
export function presentTool(
  ctx: Context,
  scope: ScopeKey | undefined,
  source: ToolPresentationSource,
  activity:
    | Omit<Extract<ToolPresentationActivity, { type: 'live' }>, 'records'>
    | Extract<ToolPresentationActivity, { type: 'history' }>,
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
        ? {
            ...activity,
            activity: structuredClone(activity.activity),
            records: getTraceable(selected.context, ctx.get('harnessConversation')!).records(
              source.sessionId,
            ),
          }
        : structuredClone(activity);
    const display = selected.callback.call(target, source, input);
    if (activity.type === 'history' && display) return ownedRecord(recordOwner(selected.context), display);
  } catch (error) {
    selected.context.logger.warn('Tool presentation failed: %s', String(error));
  }
}

declare module '@mini-harness/cordis' {
  interface Events {
    'runs/tool-result': ToolResultTransform;
    /** Pure history projection or live record publication, selected by conversation scope. */
    'conversation/tool-display'(
      this: Context,
      source: ToolPresentationSource,
      activity: ToolPresentationActivity,
    ): Omit<SessionDisplayRecord, 'type' | 'plugin' | 'instanceId'> | void;
    'runs/prepare-input': InputPreparation;
    /** Repeatable message projection, including ephemeral message contributions. */
    'runs/project-messages': MessageProjection;
    /** Select the default mode of a user submission without an explicit mode. */
    'runs/default-message-mode'(this: Context): MessageMode | undefined;
  }
}
