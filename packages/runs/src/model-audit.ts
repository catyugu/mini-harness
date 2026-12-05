import { applyMessagePatch, modelMessages, type MessagePatch } from './model-context.ts';
import { isDeepStrictEqual } from 'node:util';
import {
  validateRequestSnapshot,
  type ModelRequestSnapshot,
  type NativeMessage,
} from '@mini-harness/llm/api';
import type { Plugin } from 'mini-harness/cordis';
import { modelRequestRecord, requestSettings } from './model-requests.ts';
import {
  recordIn,
  type SessionEntry,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/sessions/log-api';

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

export function modelAudit(entry: SessionEntry | undefined) {
  const request = modelRequestRecord(entry);
  if (request?.type === 'model-request' && request.request.audit) return request;
  const record = recordIn<ModelDiagnostic>(entry, namespace);
  if (record?.data.type === 'diagnostic') {
    const { id, seq, parentId, data } = record;
    return { ...data, id, seq, parentId };
  }
}

export function modelAuditEntries(log: Pick<SessionLogReader, 'entries'>) {
  return log.entries().flatMap((entry) => modelAudit(entry) ?? []);
}

function auditRequest(log: SessionLogReader, snapshot: ModelRequestSnapshot) {
  return { messagesPatch: messagePatch(modelMessages(log), snapshot.messages) };
}

function recordModelDiagnostic(log: SessionLogPort, diagnostic: Omit<ModelDiagnostic, 'type'>) {
  log.append({
    type: 'plugin-record',
    namespace,
    scope: 'session',
    data: { type: 'diagnostic', ...diagnostic },
  });
}

function requestRecord(log: SessionLogReader, id: string) {
  const entry = modelAudit(log.entry(id));
  if (entry?.type !== 'model-request') throw new Error('Model request not found');
  return entry;
}

export function requestSnapshot(log: SessionLogReader, id: string) {
  const { request, parentId } = requestRecord(log, id);
  const messages = modelMessages(log, parentId);
  if (request.audit?.messagesPatch) applyMessagePatch(messages, request.audit.messagesPatch);
  const snapshot = { ...requestSettings(log, request), messages };
  validateRequestSnapshot(snapshot);
  return snapshot;
}

export const audit = {
  request: auditRequest,
  diagnostic: recordModelDiagnostic,
};

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModelAudit: typeof audit;
  }
}

export const metadata = {
  title: 'Model Audit',
  description: 'Record replayable model requests and execution diagnostics',
};

const plugin: Plugin.Object = {
  provide: ['harnessModelAudit'],
  apply(ctx) {
    ctx.provide('harnessModelAudit', audit);
  },
};

export default plugin;
