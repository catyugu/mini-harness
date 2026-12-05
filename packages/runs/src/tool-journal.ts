import { toolFailure } from '@mini-harness/tools/execution';
import { freezeJson } from '@mini-harness/platform/json';
import type { NativeMessage, ToolCallPart } from '@mini-harness/llm/api';
import { messageRecord, transcriptMessage } from './transcript.ts';
import { validateNativeMessage, type NativeToolMessage } from '@mini-harness/llm/api';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import { applyContentDelta, contentDelta, type ContentDelta } from './content-delta.ts';

type ToolRecord =
  | { type: 'execution'; result: NativeToolMessage }
  | { type: 'accepted'; executionId: string; delta?: ContentDelta };

const namespace = 'tools/journal';

export function toolRecord(entry: SessionEntry | undefined) {
  const record = recordIn<ToolRecord>(entry, namespace);
  if (record) return { ...record.data, id: record.id, parentId: record.parentId };
}

export function recordToolExecution(log: SessionLogPort, result: NativeToolMessage) {
  validateNativeMessage(result);
  if (result.role !== 'toolResult' || result.state !== 'finished')
    throw new Error('Invalid completed tool execution');
  const data: ToolRecord = { type: 'execution', result };
  return log.append({ type: 'plugin-record', namespace, scope: 'session', data });
}

function execution(log: SessionLogReader, id: string) {
  const record = toolRecord(log.entry(id));
  if (record?.type !== 'execution') throw new Error('Tool acceptance references a missing execution');
  return record;
}

export function acceptToolResult(
  log: SessionLogPort,
  executionId: string,
  content: NativeToolMessage['content'],
) {
  const { result, parentId } = execution(log, executionId);
  validateNativeMessage({ ...result, content });
  if (parentId !== log.leafId && !log.branch().some(({ id }) => id === parentId))
    throw new Error('Tool acceptance does not belong to the execution branch');
  const data: ToolRecord = {
    type: 'accepted',
    executionId,
    delta: contentDelta(JSON.stringify(result.content), JSON.stringify(content)),
  };
  return log.append({ type: 'plugin-record', namespace, data });
}

export function originalMessage(log: SessionLogReader, entry: SessionEntry | undefined, raw = false) {
  const message = transcriptMessage(entry);
  if (message) return message.message;
  const accepted = toolRecord(entry);
  if (accepted?.type !== 'accepted') return;
  const { result } = execution(log, accepted.executionId);
  if (raw || !accepted.delta) return result;
  const content = JSON.parse(
    applyContentDelta(JSON.stringify(result.content), accepted.delta),
  ) as NativeToolMessage['content'];
  freezeJson(content);
  return Object.freeze({ ...result, content });
}

/** Never retry an unknown tool outcome after restart or provider failure. */
export function closeUnfinishedTools(log: SessionLogPort, messages: NativeMessage[], cancelled = false) {
  const pending = new Map<string, ToolCallPart>();
  for (const message of messages) {
    if (message.role === 'assistant')
      for (const part of message.content) if (part.type === 'toolCall') pending.set(part.id, part);
    if (message.role === 'toolResult') pending.delete(message.toolCallId);
  }
  if (!pending.size) return;
  const branch = new Set(log.branch().map(({ id }) => id));
  const executed = new Map(
    log.entries().flatMap((entry) => {
      const record = toolRecord(entry);
      return record?.type === 'execution' && record.parentId !== null && branch.has(record.parentId)
        ? [[record.result.toolCallId, record] as const]
        : [];
    }),
  );
  for (const call of pending.values()) {
    const execution = executed.get(call.id);
    if (execution) acceptToolResult(log, execution.id, execution.result.content);
    else
      log.append(
        messageRecord({
          message: toolFailure(
            call,
            cancelled ? 'Tool call interrupted' : 'Execution stopped before a durable result was recorded.',
            'cancelled',
          ),
        }),
      );
  }
}
