import {
  applyMessagePatch,
  modelMessages,
  type MessagePatch,
} from '@mini-harness/conversation-execution/model-context';
import { isDeepStrictEqual } from 'node:util';
import {
  validateRequestSnapshot,
  normalizeNativeMessage,
  type ModelRequestSnapshot,
  type NativeMessage,
} from '@mini-harness/llm/api';
import type { Plugin } from 'mini-harness/cordis';
import { modelRecord, requestSettings } from '@mini-harness/conversation-execution/model-requests';
import {
  recordIn,
  type SessionEntry,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/sessions/log-api';

interface AuditedRequest {
  type: 'request-replay';
  messagesPatch?: MessagePatch;
}

interface ModelDiagnostic {
  type: 'diagnostic';
  code: 'invalid-tool-calls' | 'executor-response';
  message: NativeMessage;
}

const namespace = 'runs/model-audit';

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

function auditedRequest(log: SessionLogReader, entry?: SessionEntry) {
  const request = modelRecord(entry);
  if (request?.type !== 'model-request') return;
  const replay = recordIn<AuditedRequest>(namespace, log.latest(namespace, request.id))?.data;
  if (replay?.type === 'request-replay') return { ...request, messagesPatch: replay.messagesPatch };
}

export function modelAuditEntries(log: SessionLogReader) {
  return log.entries().flatMap((entry) => {
    const diagnostic = recordIn<ModelDiagnostic>(namespace, entry);
    if (diagnostic?.data.type !== 'diagnostic') return auditedRequest(log, entry) ?? [];
    const { id, seq, parentId, data } = diagnostic;
    return { ...data, message: normalizeNativeMessage(data.message), id, seq, parentId };
  });
}

function auditRequest(
  log: SessionLogPort,
  { id, parentId }: Pick<SessionEntry, 'id' | 'parentId'>,
  snapshot: ModelRequestSnapshot,
) {
  const messagesPatch = messagePatch(modelMessages(log, parentId), snapshot.messages);
  const data: AuditedRequest = { type: 'request-replay', messagesPatch };
  log.append({ type: 'plugin-record', namespace, category: 'execution', key: id, data });
}

function recordModelDiagnostic(log: SessionLogPort, diagnostic: Omit<ModelDiagnostic, 'type'>) {
  log.append({
    type: 'plugin-record',
    namespace,
    category: 'execution',
    data: { type: 'diagnostic', ...diagnostic },
  });
}

export function requestSnapshot(log: SessionLogReader, id: string) {
  const entry = auditedRequest(log, log.entry(id));
  if (!entry) throw new Error('Model request not found');
  const { request, parentId, messagesPatch } = entry;
  const messages = modelMessages(log, parentId);
  if (messagesPatch)
    applyMessagePatch(messages, {
      ...messagesPatch,
      insert: messagesPatch.insert.map(normalizeNativeMessage),
    });
  const snapshot = { ...requestSettings(log, request), messages };
  validateRequestSnapshot(snapshot);
  return snapshot;
}

const audit = {
  request: auditRequest,
  diagnostic: recordModelDiagnostic,
};

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModelAudit: typeof audit;
  }
}

const plugin: Plugin.Object = {
  provide: ['harnessModelAudit'],
  apply(ctx) {
    ctx.provide('harnessModelAudit', audit);
  },
};

export default plugin;
