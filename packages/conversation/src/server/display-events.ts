import type { RunHistoryEntry } from '@mini-harness/runs/run-state';
import type { LiveRecord } from '@mini-harness/runs/stream';
import { scopeTarget, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { Context } from 'mini-harness/cordis';

export interface RecordProjection {
  sessionId: string;
  scope: ScopeKey | undefined;
  record: LiveRecord;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/record-projection'(projection: RecordProjection): unknown;
  }
}

export function projectRecord<T extends LiveRecord>(ctx: Context, sessionId: string, record: T): T {
  const scope = ctx.harnessSessions.runScope(sessionId);
  let current = record;
  for (const { context, callback } of ctx.events.listeners(
    'conversation/record-projection',
    scopeTarget(ctx, scope),
  )) {
    try {
      const content = callback({ sessionId, scope, record: structuredClone(current) });
      if (content !== undefined) current = { ...current, content: structuredClone(content) };
    } catch (error) {
      context.logger.warn('Record projection failed: %s', String(error));
    }
  }
  return current;
}

export function projectHistory(
  ctx: Context,
  sessionId: string,
  timeline: RunHistoryEntry[],
): RunHistoryEntry[] {
  return timeline.map((entry) => (entry.type === 'record' ? projectRecord(ctx, sessionId, entry) : entry));
}
