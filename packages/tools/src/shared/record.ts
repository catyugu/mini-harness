import type { NativeToolMessage, ToolResultState } from '@mini-harness/llm/api';

export const toolRecordOwner = { pluginId: 'core:tools', instanceId: 'core:tools' };
export const toolRecordKind = 'execution';

export interface ToolView {
  name: string;
  state: ToolResultState | 'running' | 'awaiting-user';
  content?: NativeToolMessage['content'];
  arguments?: unknown;
  details?: Record<string, unknown>;
  streams?: Readonly<Record<string, string>>;
  elapsedMs?: number;
}

export type ToolRecordMetadata = Omit<ToolView, 'content' | 'streams'> & { callId: string };

export function readToolRecord(record: {
  plugin: string;
  kind: string;
  metadata?: unknown;
  content?: unknown;
  streams?: Readonly<Record<string, string>>;
}): (ToolView & { callId: string }) | undefined {
  if (record.plugin !== toolRecordOwner.pluginId || record.kind !== toolRecordKind) return;
  return {
    ...(record.metadata as ToolRecordMetadata),
    content: record.content as ToolView['content'],
    streams: record.streams,
  };
}
