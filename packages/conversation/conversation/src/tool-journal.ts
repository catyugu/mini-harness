import { branchEntries, defineProjection } from '@mini-harness/sessions/projection';
import { freezeJson } from '@mini-harness/platform/json';
import { validateNativeMessage, type NativeToolMessage } from '@mini-harness/llm';
import { validateToolExecutionFact, type ToolExecutionFact } from '@mini-harness/tools';
import type { SessionEventIdentity } from './session-events.ts';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import { applyContentDelta, contentDelta, type ContentDelta } from './content-delta.ts';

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

const acceptedExecutions = defineProjection({
  source: 'branch',
  initial: () => new Set<string>(),
  apply(state, entry) {
    const record = toolRecord(entry);
    if (record?.type === 'accepted') state.add(record.executionId);
  },
  view: (state) => state,
});

export function recordToolExecution(
  log: SessionLogPort,
  runId: string,
  fact: ToolExecutionFact,
  acknowledgements: readonly SessionEventIdentity[] = [],
  delivery: 'pending' | 'accepted' = 'pending',
) {
  validateToolExecutionFact(fact);
  if (!runId || (delivery === 'pending' && fact.state !== 'finished'))
    throw new Error('Invalid tool execution');
  const data: ToolRecord = {
    type: 'execution',
    runId,
    fact,
    delivery,
    ...(acknowledgements.length ? { acknowledgements } : {}),
  };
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
  const { fact, runId: owner, delivery } = execution(log, executionId);
  if (owner !== runId) throw new Error('Tool result does not belong to this run');
  if (!branchEntries(log).has(executionId))
    throw new Error('Tool acceptance does not belong to the execution branch');
  if (delivery === 'accepted' || acceptedExecutions(log).has(executionId))
    throw new Error('Tool execution has already been delivered');
  validateNativeMessage({ ...modelToolMessage(fact), content, state: state ?? fact.state });
  const delta = contentDelta(JSON.stringify(fact.content), JSON.stringify(content));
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
}: ToolExecutionFact): NativeToolMessage {
  return Object.freeze({ role: 'toolResult', toolCallId, toolName, content, timestamp, state });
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
  return toolExecution(entry);
}

/** Model delivery and its stable association with the actual execution. */
export function deliveredToolResult(log: Pick<SessionLogReader, 'entry'>, entry: SessionEntry | undefined) {
  const record = toolRecord(entry);
  if (!record) return;
  if (record.type === 'execution') {
    if (record.delivery !== 'accepted') return;
    return {
      executionId: record.id,
      runId: record.runId,
      fact: record.fact,
      message: modelToolMessage(record.fact),
    };
  }
  const { fact, runId } = execution(log, record.executionId);
  const message = modelToolMessage(fact);
  const content = record.delta
    ? (JSON.parse(
        applyContentDelta(JSON.stringify(fact.content), record.delta),
      ) as NativeToolMessage['content'])
    : fact.content;
  freezeJson(content);
  return {
    executionId: record.executionId,
    fact,
    message: Object.freeze({ ...message, content, state: record.state ?? fact.state }),
    runId,
  };
}
