import { createHash } from 'node:crypto';
import type { ModelAttemptMetrics, ModelRequestMetadata, ModelRequestSnapshot } from '@mini-harness/llm/api';
import type { ToolSchema } from '@mini-harness/llm/vocabulary';
import {
  recordIn,
  type SessionEntry,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/sessions/log-api';

type RequestOrigin = { taskId: string } & ({ purpose: 'step'; step: number } | { purpose: 'summary' });
type RecordedSettings = Omit<ModelRequestMetadata, 'tools'> & { toolSchema: string | undefined };
type ModelRecord =
  | ({ type: 'model-request'; request: RecordedSettings } & RequestOrigin)
  | { type: 'tool-schema'; tools: ToolSchema[] }
  | ({ type: 'model-attempt'; requestId: string } & ModelAttemptMetrics);

const namespace = 'runs/model-requests';

export function modelRecord(entry?: SessionEntry) {
  const record = recordIn<ModelRecord>(namespace, entry);
  if (!record) return;
  const { id, seq, parentId, data } = record;
  if (data.type === 'model-attempt')
    return { ...data, firstTokenMs: data.firstTokenMs, usage: data.usage, id, seq, parentId };
  return { ...data, id, seq, parentId };
}

export function recordModelRequests(
  log: SessionLogPort,
  origin: RequestOrigin,
  audit?: (
    log: SessionLogPort,
    entry: Pick<SessionEntry, 'id' | 'parentId'>,
    snapshot: ModelRequestSnapshot,
  ) => void,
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
    const data: ModelRecord = { type: 'model-request', ...origin, request: { ...metadata, toolSchema } };
    const entry = log.append({ type: 'plugin-record', namespace, category: 'execution', data }, leaf);
    audit?.(log, entry, snapshot);
    return (metrics) => {
      const data: ModelRecord = { type: 'model-attempt', requestId: entry.id, ...metrics };
      log.append({ type: 'plugin-record', namespace, category: 'execution', data });
    };
  };
}

export function requestSettings(log: SessionLogReader, request: RecordedSettings): ModelRequestMetadata {
  const { toolSchema, ...metadata } = request;
  if (!toolSchema) return { ...metadata, tools: undefined };
  const schema = modelRecord(log.latest(namespace, toolSchema));
  if (schema?.type !== 'tool-schema') throw new Error('Missing recorded tool schema');
  return { ...metadata, tools: [...schema.tools] };
}

export function latestRequestSettings(log: SessionLogReader) {
  const ancestors = new Set(log.branch().map(({ id }) => id));
  for (const entry of log.entries().reverse()) {
    if (!entry.parentId || !ancestors.has(entry.parentId)) continue;
    const record = modelRecord(entry);
    if (record?.type === 'model-request' && record.purpose === 'step')
      return requestSettings(log, record.request);
  }
}
