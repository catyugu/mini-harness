import type { Context } from '@mini-harness/cordis';
import { scopeTarget } from '@mini-harness/scopes';
import { recordOwner } from '@mini-harness/record-source';
import { defineProjection } from '@mini-harness/session-projection';
import { createHash } from 'node:crypto';
import type {
  ModelAttemptMetrics,
  ModelRequestMetadata,
  ModelRequestSnapshot,
  NativeAssistantMessage,
} from '@mini-harness/llm';
import type { ToolSchema } from '@mini-harness/llm';
import {
  recordIn,
  type SessionEntry,
  type PluginRecord,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/session-log';

type RequestOrigin = { taskId: string } & ({ purpose: 'step'; step: number } | { purpose: 'summary' });
type RecordedSettings = Omit<ModelRequestMetadata, 'tools'> & { toolSchema?: string };
type ModelRecord =
  | ({ type: 'model-request'; request: RecordedSettings } & RequestOrigin)
  | { type: 'tool-schema'; tools: ToolSchema[] }
  | ({ type: 'model-attempt'; requestId: string } & ModelAttemptMetrics);

const namespace = 'runs/model-requests';

export function modelRecord(entry: SessionEntry | undefined) {
  const record = recordIn<ModelRecord>(entry, namespace);
  if (!record) return;
  const { id, seq, parentId, data } = record;
  return { ...data, id, seq, parentId };
}

type ModelObservation =
  | { type: 'request'; entry: Pick<SessionEntry, 'id' | 'parentId'>; snapshot: ModelRequestSnapshot }
  | { type: 'diagnostic'; code: 'invalid-tool-calls'; message: NativeAssistantMessage };

declare module '@mini-harness/cordis' {
  interface Events {
    'runs/model-observed'(
      sessionId: string,
      observation: ModelObservation,
    ): Pick<PluginRecord, 'data' | 'key'> | undefined;
  }
}

/** Observers contribute execution records, never a writer or the live request. */
export function observeModel(ctx: Context, log: SessionLogPort, observation: ModelObservation) {
  const target = scopeTarget(ctx);
  for (const { context, callback } of ctx.events.listeners('runs/model-observed', target)) {
    let record: PluginRecord;
    try {
      const contribution = callback(log.sessionId, structuredClone(observation));
      if (!contribution) continue;
      const { key, data } = contribution;
      if (key !== undefined && (typeof key !== 'string' || !key)) throw new Error('Invalid observation key');
      const owner = recordOwner(context).instanceId;
      record = {
        type: 'plugin-record',
        category: 'execution',
        namespace: 'plugin:' + owner,
        ...(key === undefined ? {} : { key }),
        data: JSON.parse(JSON.stringify(data)),
      };
    } catch (error) {
      context.logger.warn('Model observation failed: %s', String(error));
      continue;
    }
    // Only a validated, owner-bound record reaches the writer; real log faults remain fatal.
    log.append(record);
  }
}

export function recordModelRequests(
  ctx: Context,
  log: SessionLogPort,
  origin: RequestOrigin,
): (snapshot: ModelRequestSnapshot) => (metrics: ModelAttemptMetrics) => void {
  if (origin.purpose === 'step' && (!Number.isSafeInteger(origin.step) || origin.step < 1))
    throw new Error('Invalid model step');
  return (snapshot) => {
    const { messages: _messages, tools, ...metadata } = snapshot;
    const leaf = log.leafId;
    const toolSchema = tools && createHash('sha256').update(JSON.stringify(tools)).digest('hex');
    if (toolSchema && tools && !log.latest(namespace, toolSchema)) {
      const data: ModelRecord = { type: 'tool-schema', tools };
      log.append({ type: 'plugin-record', namespace, category: 'execution', key: toolSchema, data }, leaf);
    }
    const data: ModelRecord = {
      type: 'model-request',
      ...origin,
      request: { ...metadata, ...(toolSchema ? { toolSchema } : {}) },
    };
    const entry = log.append({ type: 'plugin-record', namespace, category: 'execution', data }, leaf);
    observeModel(ctx, log, { type: 'request', entry: { id: entry.id, parentId: entry.parentId }, snapshot });
    return (metrics) => {
      const data: ModelRecord = { type: 'model-attempt', requestId: entry.id, ...metrics };
      log.append({ type: 'plugin-record', namespace, category: 'execution', data });
    };
  };
}

export function requestSettings(log: SessionLogReader, request: RecordedSettings): ModelRequestMetadata {
  const { toolSchema, ...metadata } = request;
  if (!toolSchema) return metadata;
  const schema = modelRecord(log.latest(namespace, toolSchema));
  if (schema?.type !== 'tool-schema') throw new Error('Missing recorded tool schema');
  return { ...metadata, tools: [...schema.tools] };
}

export const latestRequestSettings = defineProjection({
  source: 'branch-log',
  initial: () => ({ request: undefined as RecordedSettings | undefined }),
  apply(state, entry) {
    const record = modelRecord(entry);
    if (record?.type === 'model-request' && record.purpose === 'step') state.request = record.request;
  },
  view: (state, log) => state.request && requestSettings(log, state.request),
});
