import { modelContext } from './model-context.ts';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  validateRequestSnapshot,
  type LlmRequest,
  type ModelRequestMetadata,
  type NativeMessage,
  type NativeUsage,
} from '@mini-harness/llm/api';
import type { ToolSchema } from '@mini-harness/llm/vocabulary';
import type { SessionEntry, SessionLogPort, SessionLogReader } from '@mini-harness/sessions/log-api';

interface MessagePatch {
  start: number;
  deleteCount: number;
  insert: NativeMessage[];
}

interface RecordedModelRequest extends Omit<ModelRequestMetadata, 'tools'> {
  toolSchema?: string;
  purpose?: 'summary';
  messagesPatch?: MessagePatch;
}

export interface ModelAttempt {
  requestId: string;
  runId: string;
  summary?: true;
  step?: number;
  elapsedMs: number;
  firstTokenMs?: number;
  usage?: NativeUsage;
}

type ModelAudit =
  | { type: 'model-request'; request: RecordedModelRequest }
  | ({ type: 'model-attempt' } & ModelAttempt)
  | { type: 'tool-schema'; tools: ToolSchema[] }
  | { type: 'diagnostic'; code: 'invalid-tool-calls' | 'executor-response'; message: NativeMessage };

const owner = { pluginId: 'run-execution', instanceId: 'run-execution' };

/** Store only the divergent interval of a transformed model context. */
function messagePatch(base: NativeMessage[], actual: NativeMessage[]): MessagePatch | undefined {
  let start = 0;
  while (start < base.length && start < actual.length && isDeepStrictEqual(base[start], actual[start]))
    start++;
  if (start === base.length && start === actual.length) return;
  let endBase = base.length,
    endActual = actual.length;
  while (
    endBase > start &&
    endActual > start &&
    isDeepStrictEqual(base[endBase - 1], actual[endActual - 1])
  ) {
    endBase--;
    endActual--;
  }
  return { start, deleteCount: endBase - start, insert: actual.slice(start, endActual) };
}

export function modelAudit(entry: SessionEntry | undefined) {
  if (
    entry?.type !== 'plugin-record' ||
    entry.owner.instanceId !== owner.instanceId ||
    entry.owner.pluginId !== owner.pluginId
  )
    return;
  const { id, seq, parentId } = entry;
  return { ...(entry.data as ModelAudit), id, seq, parentId };
}

export function modelAuditEntries(log: Pick<SessionLogReader, 'entries'>) {
  return log.entries().flatMap((entry) => modelAudit(entry) ?? []);
}

function append(log: SessionLogPort, data: ModelAudit, expectedLeaf?: string | null, key?: string) {
  return log.append({ type: 'plugin-record', owner, scope: 'session', key, data }, expectedLeaf);
}

export function recordModelRequest(
  log: SessionLogPort,
  snapshot: Omit<LlmRequest, 'signal'>,
  purpose?: 'summary',
) {
  const { messages, tools, model, systemPrompt, thinkingLevel, maxTokens, inputMeasurement } = snapshot;
  validateRequestSnapshot(snapshot);
  const { leafId, contextMessages } = modelContext(log);
  const messagesPatch = messagePatch(contextMessages, messages);
  const toolSchema = tools && createHash('sha256').update(JSON.stringify(tools)).digest('hex');
  if (toolSchema && tools && !log.latest(owner, toolSchema))
    append(log, { type: 'tool-schema', tools }, leafId, toolSchema);
  return append(
    log,
    {
      type: 'model-request',
      request: {
        model,
        systemPrompt,
        thinkingLevel,
        maxTokens,
        inputMeasurement,
        toolSchema,
        purpose,
        messagesPatch,
      },
    },
    leafId,
  );
}

export function recordModelAttempt(log: SessionLogPort, attempt: ModelAttempt) {
  if (
    modelAudit(log.entry(attempt.requestId))?.type !== 'model-request' ||
    !Number.isFinite(attempt.elapsedMs) ||
    attempt.elapsedMs < 0
  )
    throw new Error('Invalid recorded model attempt');
  append(log, { type: 'model-attempt', ...attempt });
}

export function recordModelDiagnostic(
  log: SessionLogPort,
  diagnostic: Omit<Extract<ModelAudit, { type: 'diagnostic' }>, 'type'>,
) {
  append(log, { type: 'diagnostic', ...diagnostic });
}

function requestRecord(log: SessionLogReader, id: string) {
  const entry = modelAudit(log.entry(id));
  if (entry?.type !== 'model-request') throw new Error('Model request not found');
  return entry;
}

function definition(log: SessionLogReader, request: RecordedModelRequest) {
  const { toolSchema, messagesPatch: _, purpose: _purpose, ...metadata } = request;
  if (!toolSchema) return metadata;
  const schema = modelAudit(log.latest(owner, toolSchema));
  if (schema?.type !== 'tool-schema') throw new Error('Missing recorded tool schema');
  return { ...metadata, tools: schema.tools };
}

export function requestDefinition(log: SessionLogReader, id: string): ModelRequestMetadata {
  return definition(log, requestRecord(log, id).request);
}

export function requestSnapshot(log: SessionLogReader, id: string) {
  const { request, parentId } = requestRecord(log, id);
  const { contextMessages: messages } = modelContext(log, parentId);
  if (request.messagesPatch) {
    const { start, deleteCount, insert } = request.messagesPatch;
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(deleteCount) ||
      deleteCount < 0 ||
      start + deleteCount > messages.length ||
      !Array.isArray(insert)
    )
      throw new Error('Invalid model request message splice');
    messages.splice(start, deleteCount, ...insert);
  }
  const snapshot = { ...definition(log, request), messages };
  validateRequestSnapshot(snapshot);
  return snapshot;
}
