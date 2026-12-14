import { branchEntries, defineProjection } from '@mini-harness/sessions/projection';
import { freezeJson } from '@mini-harness/platform/json';
import { validateNativeMessage, type NativeMessage, type NativeToolMessage } from '@mini-harness/llm';
import {
  decodeToolFact,
  encodeToolFact,
  messageRecord,
  transcriptMessage,
  type StoredToolFact,
} from './transcript.ts';
import type { ToolExecutionFact } from '@mini-harness/tools';
import type { SessionEventIdentity } from './session-events.ts';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import { applyContentDelta, contentDelta, type ContentDelta } from './content-delta.ts';

type ToolRecord =
  | { type: 'execution'; runId: string; result: StoredToolFact }
  | { type: 'accepted'; executionId: string; delta?: ContentDelta; state?: 'error' | 'cancelled' };

const namespace = 'tools/journal';

export function toolRecord(entry: SessionEntry | undefined) {
  const record = recordIn<ToolRecord>(entry, namespace);
  if (!record) return;
  const { data, id, parentId } = record;
  if (data.type === 'execution' && (typeof data.runId !== 'string' || !data.runId))
    throw new Error('Invalid tool execution run ID');
  return { ...data, id, parentId };
}

const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);
const calls = defineProjection({
  source: 'branch',
  initial: () =>
    new Map<string, Readonly<{ parentId: string | null; arguments: Readonly<Record<string, unknown>> }>>(),
  apply(state, entry) {
    const record = transcriptMessage(entry);
    if (record?.message.role !== 'assistant') return;
    for (const part of record.message.content) {
      if (part.type === 'toolCall')
        state.set(
          callKey(record.runId, part.id),
          Object.freeze({ parentId: entry.parentId, arguments: part.arguments }),
        );
    }
  },
  view: (state) => state,
});

/** Selected-branch call metadata is shared by domain queries and presentation. */
export function toolCall(log: SessionLogReader, runId: string, callId: string, leafId = log.leafId) {
  return calls(log, leafId).get(callKey(runId, callId));
}

export function recordToolExecution(
  log: SessionLogPort,
  runId: string,
  fact: ToolExecutionFact,
  acknowledgements: readonly SessionEventIdentity[] = [],
) {
  if (!runId || fact.state !== 'finished') throw new Error('Invalid completed tool execution');
  const data: ToolRecord = { type: 'execution', runId, result: encodeToolFact(fact, acknowledgements) };
  return log.append({ type: 'plugin-record', namespace, data });
}

export function recordDeliveredToolResult(
  log: SessionLogPort,
  runId: string,
  fact: ToolExecutionFact,
  acknowledgements: readonly SessionEventIdentity[],
) {
  return log.append(messageRecord({ message: encodeToolFact(fact, acknowledgements), runId }));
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
  validateNativeMessage({ ...modelToolMessage(result), content, state: state ?? result.state });
  if (!branchEntries(log).has(executionId))
    throw new Error('Tool acceptance does not belong to the execution branch');
  const delta = contentDelta(JSON.stringify(result.content), JSON.stringify(content));
  const data: ToolRecord = {
    type: 'accepted',
    executionId,
    ...(state ? { state } : {}),
    ...(delta ? { delta } : {}),
  };
  return log.append({ type: 'plugin-record', namespace, data });
}

function modelToolMessage({
  toolCallId,
  toolName,
  content,
  timestamp,
  state,
}: StoredToolFact): NativeToolMessage {
  return Object.freeze({ role: 'toolResult', toolCallId, toolName, content, timestamp, state });
}

/** An actual execution appears once, at its durable result entry (not at acceptance). */
export function toolExecution(entry: SessionEntry | undefined) {
  const raw = toolRecord(entry);
  const transcript = raw ? undefined : transcriptMessage(entry);
  const source =
    raw?.type === 'execution'
      ? { result: raw.result, runId: raw.runId }
      : transcript?.message.role === 'toolResult'
        ? { result: transcript.message, runId: transcript.runId }
        : undefined;
  if (source)
    return {
      runId: source.runId,
      fact: decodeToolFact(source.result),
      acknowledgements: source.result.acknowledgedEvents ?? [],
    };
}

/** Match the actual execution with the accepted model-visible result without duplicating output. */
export function deliveredToolResult(
  log: Pick<SessionLogReader, 'entry'>,
  entry: SessionEntry | undefined,
  raw = false,
) {
  const transcript = transcriptMessage(entry);
  if (transcript?.message.role === 'toolResult')
    return {
      runId: transcript.runId,
      fact: decodeToolFact(transcript.message),
      message: modelToolMessage(transcript.message),
    };
  const accepted = toolRecord(entry);
  if (accepted?.type !== 'accepted') return;
  const { result, runId } = execution(log, accepted.executionId);
  const fact = decodeToolFact(result);
  const message = modelToolMessage(result);
  if (raw || (!accepted.delta && !accepted.state)) return { fact, message, runId };
  const content = accepted.delta
    ? (JSON.parse(
        applyContentDelta(JSON.stringify(result.content), accepted.delta),
      ) as NativeToolMessage['content'])
    : result.content;
  freezeJson(content);
  return {
    fact,
    message: Object.freeze({ ...message, content, state: accepted.state ?? result.state }),
    runId,
  };
}

export function storedMessage(
  log: Pick<SessionLogReader, 'entry'>,
  entry: SessionEntry | undefined,
  raw = false,
): { message: NativeMessage; runId: string } | undefined {
  const transcript = transcriptMessage(entry);
  if (transcript && transcript.message.role !== 'toolResult') return transcript;
  const delivered = deliveredToolResult(log, entry, raw);
  if (delivered) return { message: delivered.message, runId: delivered.runId };
}
