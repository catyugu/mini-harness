import type { NativeToolMessage, ToolResultState } from '@mini-harness/llm/message';

export interface ToolDisplay {
  name: string;
  state: ToolResultState | 'running';
  content?: NativeToolMessage['content'];
  arguments?: unknown;
  details?: Record<string, unknown>;
  elapsedMs?: number;
}

export const toolRecordOwner = 'tool-presentation';

export function toolRecordId(runId: string, callId: string) {
  return toolRecordOwner + ':' + JSON.stringify([runId, callId]);
}
