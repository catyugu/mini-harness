import type { SessionDisplayRecord } from '@mini-harness/record-presentation';
import type { NativeToolMessage, ToolResultState } from '@mini-harness/llm';

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

declare module '@mini-harness/cordis' {
  interface Events {
    'tool-presentation/content'(projection: ToolProjection): NativeToolMessage['content'] | undefined;
  }
}

export interface ToolDisplay {
  name: string;
  state: ToolResultState | 'running' | 'pending';
  content?: NativeToolMessage['content'];
  arguments?: unknown;
  details?: Record<string, unknown>;
  elapsedMs?: number;
}

export const toolRecordOwner = 'tool-presentation';

export function toolRecords(entries: readonly (SessionDisplayRecord | { type: string; plugin?: never })[]) {
  return entries.filter(
    (e): e is SessionDisplayRecord & { content: ToolDisplay } =>
      e.type === 'record' && e.plugin === toolRecordOwner,
  );
}

export function toolRecordId(runId: string, callId: string) {
  return toolRecordOwner + ':' + JSON.stringify([runId, callId]);
}
