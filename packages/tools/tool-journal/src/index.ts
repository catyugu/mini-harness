import { branchEntry } from '@mini-harness/session-projection';
import { freezeJson } from '@mini-harness/immutable-json';
import type { NativeToolMessage } from '@mini-harness/llm';
import { validateToolExecutionFact, type ToolExecutionFact } from '@mini-harness/tools';
import type { SessionEventIdentity } from '@mini-harness/session-event';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/session-log';
import { applyContentDelta, contentDelta, type ContentDelta } from '@mini-harness/string-delta';

type ToolRecord =
  | {
      type: 'execution';
      runId: string;
      fact: ToolExecutionFact;
      delivery: 'pending' | 'accepted';
      acknowledgements?: readonly SessionEventIdentity[];
    }
  | { type: 'accepted'; executionId: string; delta?: ContentDelta; state?: 'error' | 'cancelled' };

const namespace = 'tools/journal';

function toolRecord(entry: SessionEntry | undefined) {
  const record = recordIn<ToolRecord>(entry, namespace);
  if (!record) return;
  const { data, id } = record;
  if (data.type === 'execution') {
    if (
      typeof data.runId !== 'string' ||
      !data.runId ||
      (data.delivery !== 'pending' && data.delivery !== 'accepted')
    )
      throw new Error('Invalid tool execution');
    validateToolExecutionFact(data.fact);
    const events = data.acknowledgements;
    if (
      events !== undefined &&
      (!Array.isArray(events) ||
        events.some(
          (event) => !event || typeof event.namespace !== 'string' || typeof event.key !== 'string',
        ))
    )
      throw new Error('Invalid tool event acknowledgement');
  }
  return { ...data, id };
}

export function recordToolExecution(
  log: SessionLogPort,
  runId: string,
  fact: ToolExecutionFact,
  callEntryId: string,
  acknowledge: (
    source: ToolAcknowledgementSource,
    fact: ToolExecutionFact,
  ) => readonly SessionEventIdentity[] = () => [],
  delivery: 'pending' | 'accepted' = 'pending',
) {
  validateToolExecutionFact(fact);
  if (!runId || (delivery === 'pending' && fact.state !== 'finished'))
    throw new Error('Invalid tool execution');
  const leaf = log.leafId;
  const key = JSON.stringify([callEntryId, fact.toolCallId]);
  const acknowledgements = acknowledge({ sessionId: log.sessionId, runId, leafId: leaf }, fact);
  if (log.latest(namespace, key)) throw new Error('Tool call has already settled: ' + fact.toolCallId);
  const data: ToolRecord = {
    type: 'execution',
    runId,
    fact,
    delivery,
    ...(acknowledgements.length ? { acknowledgements } : {}),
  };
  return log.append({ type: 'plugin-record', namespace, key, data }, leaf);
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
  const { fact, runId: owner, delivery } = execution(log, executionId);
  if (owner !== runId) throw new Error('Tool result does not belong to this run');
  if (!branchEntry(log, executionId))
    throw new Error('Tool acceptance does not belong to the execution branch');
  if (delivery === 'accepted' || log.latest(namespace, executionId))
    throw new Error('Tool execution has already been delivered');
  const delta = contentDelta(JSON.stringify(fact.content), JSON.stringify(content));
  const data: ToolRecord = {
    type: 'accepted',
    executionId,
    ...(state ? { state } : {}),
    ...(delta ? { delta } : {}),
  };
  return log.append({ type: 'plugin-record', namespace, key: executionId, data });
}

/** A settlement is counted once, independently of model delivery. */
export function toolExecution(entry: SessionEntry | undefined) {
  const record = toolRecord(entry);
  if (record?.type === 'execution') return { runId: record.runId, fact: record.fact };
}

export function toolEventAcknowledgements(entry: SessionEntry) {
  const record = toolRecord(entry);
  return record?.type === 'execution' ? (record.acknowledgements ?? []) : [];
}

/** Read the actual execution even when a delivery entry identifies it. */
export function originalToolExecution(log: Pick<SessionLogReader, 'entry'>, entry: SessionEntry | undefined) {
  const record = toolRecord(entry);
  if (record?.type === 'accepted') return toolExecution(log.entry(record.executionId));
  if (record?.type === 'execution') return { runId: record.runId, fact: record.fact };
}

/** Model delivery and its stable association with the actual execution. */
export function deliveredToolResult(log: Pick<SessionLogReader, 'entry'>, entry: SessionEntry | undefined) {
  const record = toolRecord(entry);
  if (!record || (record.type === 'execution' && record.delivery !== 'accepted')) return;
  const {
    fact,
    runId,
    id: executionId,
  } = record.type === 'execution' ? record : execution(log, record.executionId);
  const { toolCallId, toolName, timestamp } = fact;
  const content =
    record.type === 'accepted' && record.delta
      ? (JSON.parse(
          applyContentDelta(JSON.stringify(fact.content), record.delta),
        ) as NativeToolMessage['content'])
      : fact.content;
  const state = record.type === 'accepted' ? (record.state ?? fact.state) : fact.state;
  freezeJson(content);
  const message: NativeToolMessage = Object.freeze({
    role: 'toolResult',
    toolCallId,
    toolName,
    timestamp,
    content,
    state,
  });
  return { executionId, runId, fact, message };
}

export type ToolAcknowledgementSource = Readonly<{ sessionId: string; runId: string; leafId: string | null }>;
