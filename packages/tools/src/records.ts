import type { NativeToolMessage, ToolCallPart } from '@mini-harness/llm/api';
import type { ToolUpdate } from './api.ts';
import { toolRecordOwner, toolRecordKind, type ToolRecordMetadata } from './shared/record.ts';

export const toolRecordId = (runId: string, callId: string) => 'tool:' + JSON.stringify([runId, callId]);

export function toolProgressRecord(runId: string, call: ToolCallPart, update: ToolUpdate = {}) {
  const metadata: ToolRecordMetadata = {
    callId: call.id,
    name: call.name,
    arguments: call.arguments,
    state: update.state ?? 'running',
  };
  return {
    type: 'record' as const,
    id: toolRecordId(runId, call.id),
    plugin: toolRecordOwner.pluginId,
    instanceId: toolRecordOwner.instanceId,
    kind: toolRecordKind,
    title: call.name,
    metadata,
    content: update.content,
  };
}

export function toolResultRecord(runId: string, call: ToolCallPart, result: NativeToolMessage) {
  const { details, detailKeys } = result;
  const metadata: ToolRecordMetadata = {
    callId: call.id,
    name: call.name,
    arguments: call.arguments,
    state: result.state,
    elapsedMs: result.elapsedMs,
    details:
      details && detailKeys
        ? Object.fromEntries(
            detailKeys.filter((key) => Object.hasOwn(details, key)).map((key) => [key, details[key]]),
          )
        : undefined,
  };
  return {
    owner: toolRecordOwner,
    id: toolRecordId(runId, call.id),
    kind: toolRecordKind,
    title: call.name,
    source: ['message', 'content'],
    metadata,
  };
}
