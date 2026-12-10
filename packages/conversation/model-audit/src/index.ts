import { defineProjection } from '@mini-harness/sessions/projection';
import {
  applyMessagePatch,
  modelMessages,
  type MessagePatch,
} from '@mini-harness/conversation/model-context';
import { isDeepStrictEqual } from 'node:util';
import {
  validateRequestSnapshot,
  type ModelRequestSnapshot,
  type NativeMessage,
} from '@mini-harness/llm/api';
import type { Plugin } from 'mini-harness/cordis';
import { modelRecord, requestSettings } from '@mini-harness/conversation/model-requests';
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

function auditedRequest(log: SessionLogReader, entry: SessionEntry | undefined) {
  const request = modelRecord(entry);
  if (request?.type !== 'model-request') return;
  const replay = recordIn<AuditedRequest>(log.latest(namespace, request.id), namespace)?.data;
  if (replay?.type === 'request-replay') return { ...request, messagesPatch: replay.messagesPatch };
}

type AuditEntry =
  | NonNullable<ReturnType<typeof auditedRequest>>
  | (ModelDiagnostic & Pick<SessionEntry, 'id' | 'seq' | 'parentId'>);

export const modelAuditEntries = defineProjection({
  source: 'log',
  initial: () => new Map<string, AuditEntry>(),
  apply(entries, entry, log) {
    const diagnostic = recordIn<ModelDiagnostic>(entry, namespace);
    if (diagnostic?.data.type === 'diagnostic') {
      const { id, seq, parentId, data } = diagnostic;
      entries.set(id, { ...data, id, seq, parentId });
      return;
    }
    const replay = recordIn<AuditedRequest>(entry, namespace);
    const request = auditedRequest(
      log,
      replay?.data.type === 'request-replay' && replay.key ? log.entry(replay.key) : entry,
    );
    if (request) entries.set(request.id, request);
  },
  view: (entries) => [...entries.values()],
});

function auditRequest(
  log: SessionLogPort,
  { id, parentId }: Pick<SessionEntry, 'id' | 'parentId'>,
  snapshot: ModelRequestSnapshot,
) {
  const messagesPatch = messagePatch(modelMessages(log, parentId), snapshot.messages);
  const data: AuditedRequest = { type: 'request-replay', ...(messagesPatch ? { messagesPatch } : {}) };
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
  if (messagesPatch) applyMessagePatch(messages, messagesPatch);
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
