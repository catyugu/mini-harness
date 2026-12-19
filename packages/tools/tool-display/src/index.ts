import type { Context } from '@mini-harness/cordis';
import { scopeChainOf, scopeOf, scopeTarget, type ScopeKey } from '@mini-harness/scopes';
import type { ToolExecutionFact } from '@mini-harness/tools';
import type { SessionDisplayRecord } from '@mini-harness/record-presentation';
import type { NativeToolMessage, ToolCallPart } from '@mini-harness/llm';
import { ownedRecord, recordOwner } from '@mini-harness/session-record-view';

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
  const listeners = ctx.events.listeners('conversation/tool-display', target);
  const first = new Map<ScopeKey | undefined, (typeof listeners)[number]>();
  for (const listener of listeners) {
    const key = scopeOf(listener.context);
    if (!first.has(key)) first.set(key, listener);
  }
  let selected = first.get(undefined);
  for (const key of scopeChainOf(scope)) {
    const local = first.get(key);
    if (local) {
      selected = local;
      break;
    }
  }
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
