import { createHash } from 'node:crypto';
import {
  validateRequestSnapshot,
  type ModelAttemptMetrics,
  type ModelRequestMetadata,
  type ModelRequestSnapshot,
} from '@mini-harness/llm/api';
import type { ToolSchema } from '@mini-harness/llm/vocabulary';
import {
  recordIn,
  type SessionEntry,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/sessions/log-api';
import type { MessagePatch } from './model-context.ts';

export interface RecordedModelRequest extends Omit<ModelRequestMetadata, 'tools'> {
  toolSchema?: string;
  purpose?: 'summary';
  audit?: { messagesPatch?: MessagePatch };
}

export interface ModelAttempt extends ModelAttemptMetrics {
  requestId: string;
  runId: string;
  summary?: true;
  step?: number;
}

type RequestRecord =
  | { type: 'model-request'; request: RecordedModelRequest }
  | { type: 'tool-schema'; tools: ToolSchema[] };

type AttemptRecord = { type: 'model-attempt' } & ModelAttempt;

const namespace = 'llm/request';
// Attempts retain their on-disk address. Audit diagnostics share the namespace.
const attemptNamespace = 'runs/model-audit';

export function modelAttemptRecord(entry: SessionEntry | undefined) {
  const record = recordIn<AttemptRecord>(entry, attemptNamespace);
  if (record?.data.type !== 'model-attempt') return;
  const { id, seq, parentId, data } = record;
  return { ...data, id, seq, parentId };
}

export function recordModelAttempt(log: SessionLogPort, attempt: ModelAttempt) {
  if (
    modelRequestRecord(log.entry(attempt.requestId))?.type !== 'model-request' ||
    !Number.isFinite(attempt.elapsedMs) ||
    attempt.elapsedMs < 0
  )
    throw new Error('Invalid recorded model attempt');
  const data: AttemptRecord = { type: 'model-attempt', ...attempt };
  log.append({ type: 'plugin-record', namespace: attemptNamespace, scope: 'session', data });
}

export function modelRequestRecord(entry: SessionEntry | undefined) {
  const record = recordIn<RequestRecord>(entry, namespace);
  if (!record) return;
  const { id, seq, parentId, data } = record;
  return { ...data, id, seq, parentId };
}

export function recordRequest(
  log: SessionLogPort,
  snapshot: ModelRequestSnapshot,
  purpose?: 'summary',
  audit?: RecordedModelRequest['audit'],
) {
  const { messages: _messages, tools, ...metadata } = snapshot;
  validateRequestSnapshot(snapshot);
  const leaf = log.leafId;
  const toolSchema = tools && createHash('sha256').update(JSON.stringify(tools)).digest('hex');
  if (toolSchema && tools && !log.latest(namespace, toolSchema))
    log.append(
      {
        type: 'plugin-record',
        namespace,
        scope: 'session',
        key: toolSchema,
        data: { type: 'tool-schema', tools },
      },
      leaf,
    );
  return log.append(
    {
      type: 'plugin-record',
      namespace,
      scope: 'session',
      data: { type: 'model-request', request: { ...metadata, toolSchema, purpose, audit } },
    },
    leaf,
  );
}

export function requestSettings(log: SessionLogReader, request: RecordedModelRequest): ModelRequestMetadata {
  const { toolSchema, purpose: _purpose, audit: _audit, ...metadata } = request;
  if (!toolSchema) return metadata;
  const schema = modelRequestRecord(log.latest(namespace, toolSchema));
  if (schema?.type !== 'tool-schema') throw new Error('Missing recorded tool schema');
  return { ...metadata, tools: schema.tools };
}

export function latestRequestSettings(log: SessionLogReader) {
  const ancestors = new Set(log.branch().map(({ id }) => id));
  for (const entry of log.entries().reverse()) {
    if (!entry.parentId || !ancestors.has(entry.parentId)) continue;
    const record = modelRequestRecord(entry);
    if (record?.type === 'model-request' && !record.request.purpose)
      return requestSettings(log, record.request);
  }
}
