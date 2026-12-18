import type { Context } from '@mini-harness/cordis';
import { rankScoped, scopeOf, scopeTarget, type ScopeKey } from '@mini-harness/scopes';
import type { ToolExecutionFact } from '@mini-harness/tools';
import type { SessionDisplayRecord } from '@mini-harness/record-presentation';
import type { NativeToolMessage, ToolCallPart } from '@mini-harness/llm';
import { ownedRecord } from '@mini-harness/session-record-view';
import { recordOwner } from '@mini-harness/record-owner';

export type ToolPresentationActivity =
  | { type: 'progress'; call: ToolCallPart; content?: NativeToolMessage['content'] }
  | { type: 'output'; callId: string; text: string; channel: string }
  | { type: 'history'; fact: ToolExecutionFact; message?: NativeToolMessage; arguments: unknown };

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
    const display = selected.callback.call(target, source, structuredClone(activity));
    if (activity.type === 'history' && display) return ownedRecord(recordOwner(selected.context), display);
  } catch (error) {
    selected.context.logger.warn('Tool presentation failed: %s', String(error));
  }
}

declare module '@mini-harness/cordis' {
  interface Events {
    /** Pure history projection or live record publication, selected by conversation scope. */
    'conversation/tool-display'(
      this: Context,
      source: ToolPresentationSource,
      activity: ToolPresentationActivity,
    ): Omit<SessionDisplayRecord, 'type' | 'plugin' | 'instanceId'> | void;
  }
}
