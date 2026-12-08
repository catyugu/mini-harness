import { freezeJson } from '@mini-harness/platform/json';
import {
  normalizeNativeMessage,
  validateNativeMessage,
  type NativeMessage,
  type NativeToolMessage,
} from '@mini-harness/llm/api';
import { transcriptMessage } from './transcript.ts';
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

export function toolRecord(entry?: SessionEntry) {
  const record = recordIn<ToolRecord>(namespace, entry);
  if (!record) return;
  const { data, id, parentId } = record;
  if (data.type === 'execution') {
    if (typeof data.runId !== 'string' || !data.runId) throw new Error('Invalid tool execution run ID');
    return { ...data, result: normalizeNativeMessage(data.result), id, parentId };
  }
  return { ...data, id, parentId };
}

export function recordToolExecution(log: SessionLogPort, runId: string, result: NativeToolMessage) {
  validateNativeMessage(result);
  if (!runId || result.role !== 'toolResult' || result.state !== 'finished')
    throw new Error('Invalid completed tool execution');
  const data: ToolRecord = { type: 'execution', runId, result };
  return log.append({ type: 'plugin-record', namespace, data });
}

function execution(log: Pick<SessionLogReader, 'entry'>, id: string) {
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
  const { result, runId: owner } = execution(log, executionId);
  if (owner !== runId) throw new Error('Tool result does not belong to this run');
  validateNativeMessage({ ...result, content });
  if (!log.branch().some(({ id }) => id === executionId))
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
  log: Pick<SessionLogReader, 'entry'>,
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
