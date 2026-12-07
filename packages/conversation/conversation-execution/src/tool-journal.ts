import { toolFailure } from '@mini-harness/tools/execution';
import { freezeJson } from '@mini-harness/platform/json';
import {
  validateNativeMessage,
  type NativeMessage,
  type NativeToolMessage,
  type ToolCallPart,
} from '@mini-harness/llm/api';
import { messageRecord, transcriptMessage } from './transcript.ts';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import { applyContentDelta, contentDelta, type ContentDelta } from './content-delta.ts';

type ToolRecord =
  | { type: 'execution'; runId: string; result: NativeToolMessage }
  | { type: 'accepted'; executionId: string; delta?: ContentDelta; state?: 'error' | 'cancelled' };

const namespace = 'tools/journal';
const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);

export function toolRecord(entry: SessionEntry | undefined) {
  const record = recordIn<ToolRecord>(entry, namespace);
  if (!record) return;
  const { data, id, parentId } = record;
  if (data.type === 'execution' && (typeof data.runId !== 'string' || !data.runId))
    throw new Error('Invalid tool execution run ID');
  return { ...data, id, parentId };
}

export function recordToolExecution(log: SessionLogPort, runId: string, result: NativeToolMessage) {
  validateNativeMessage(result);
  if (!runId || result.role !== 'toolResult' || result.state !== 'finished')
    throw new Error('Invalid completed tool execution');
  const data: ToolRecord = { type: 'execution', runId, result };
  return log.append({ type: 'plugin-record', namespace, scope: 'session', data });
}

function execution(log: SessionLogReader, id: string) {
  const record = toolRecord(log.entry(id));
  if (record?.type !== 'execution') throw new Error('Tool acceptance references a missing execution');
  return record;
}

export function acceptToolResult(
  log: SessionLogPort,
  runId: string,
  executionId: string,
  content: NativeToolMessage['content'],
  state?: 'error' | 'cancelled',
) {
  const { result, parentId, runId: owner } = execution(log, executionId);
  if (owner !== runId) throw new Error('Tool result does not belong to this run');
  validateNativeMessage({ ...result, content });
  if (parentId !== log.leafId && !log.branch().some(({ id }) => id === parentId))
    throw new Error('Tool acceptance does not belong to the execution branch');
  const data: ToolRecord = {
    type: 'accepted',
    executionId,
    state,
    delta: contentDelta(JSON.stringify(result.content), JSON.stringify(content)),
  };
  return log.append({ type: 'plugin-record', namespace, data });
}

export function storedMessage(
  log: SessionLogReader,
  entry: SessionEntry | undefined,
  raw = false,
): { message: NativeMessage; runId: string } | undefined {
  const message = transcriptMessage(entry);
  if (message) return message;
  const accepted = toolRecord(entry);
  if (accepted?.type !== 'accepted') return;
  const { result, runId } = execution(log, accepted.executionId);
  if (raw || (!accepted.delta && !accepted.state)) return { message: result, runId };
  const content = accepted.delta
    ? (JSON.parse(
        applyContentDelta(JSON.stringify(result.content), accepted.delta),
      ) as NativeToolMessage['content'])
    : result.content;
  freezeJson(content);
  return { message: Object.freeze({ ...result, content, state: accepted.state ?? result.state }), runId };
}

export function pendingToolCalls(log: SessionLogReader, branch: readonly SessionEntry[]) {
  const pending = new Map<string, { entryId: string; runId: string; call: ToolCallPart }>();
  for (const entry of branch) {
    const stored = storedMessage(log, entry, true);
    if (!stored) continue;
    const { message, runId } = stored;
    if (message.role === 'assistant') {
      for (const call of message.content)
        if (call.type === 'toolCall')
          pending.set(callKey(runId, call.id), { entryId: entry.id, call, runId });
    } else if (message.role === 'toolResult') pending.delete(callKey(runId, message.toolCallId));
  }
  return pending;
}

/** Never retry an unknown tool outcome after restart or provider failure. */
export function closeUnfinishedTools(log: SessionLogPort, cancelled = false) {
  const branch = log.branch();
  const pending = pendingToolCalls(log, branch);
  if (!pending.size) return;
  const branchIds = new Set(branch.map(({ id }) => id));
  const executed = new Map(
    log.entries().flatMap((entry) => {
      const record = toolRecord(entry);
      return record?.type === 'execution' && record.parentId !== null && branchIds.has(record.parentId)
        ? [[callKey(record.runId, record.result.toolCallId), record] as const]
        : [];
    }),
  );
  for (const [key, { call, runId }] of pending) {
    const execution = executed.get(key);
    if (execution)
      acceptToolResult(
        log,
        runId,
        execution.id,
        [
          {
            type: 'text',
            text: 'Tool execution completed before its model-visible result could be saved.',
          },
        ],
        'cancelled',
      );
    else
      log.append(
        messageRecord({
          runId,
          message: toolFailure(
            call,
            cancelled ? 'Tool call interrupted' : 'Execution stopped before a durable result was recorded.',
            'cancelled',
          ),
        }),
      );
  }
}
