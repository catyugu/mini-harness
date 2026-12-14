import { defineProjection } from '@mini-harness/sessions/projection';
import {
  applyMessagePatch,
  modelMessages,
  type MessagePatch,
} from '@mini-harness/conversation/model-context';
import { isDeepStrictEqual } from 'node:util';
import { validateRequestSnapshot, type NativeMessage } from '@mini-harness/llm';
import type { Plugin } from '@mini-harness/cordis';
import { modelRecord, requestSettings } from '@mini-harness/conversation/model-requests';
import { type SessionEntry, type SessionLogReader } from '@mini-harness/sessions/log-api';

interface AuditedRequest {
  type: 'model-audit/request-replay';
  messagesPatch?: MessagePatch;
}

interface ModelDiagnostic {
  type: 'model-audit/diagnostic';
  code: 'invalid-tool-calls';
  message: NativeMessage;
}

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

function auditRecord(entry: SessionEntry) {
  if (
    entry.type !== 'plugin-record' ||
    entry.category !== 'execution' ||
    !entry.namespace.startsWith('plugin:')
  )
    return;
  const data = entry.data as AuditedRequest | ModelDiagnostic | undefined;
  if (data?.type === 'model-audit/request-replay' || data?.type === 'model-audit/diagnostic') return data;
}

type AuditEntry =
  | (Extract<NonNullable<ReturnType<typeof modelRecord>>, { type: 'model-request' }> & {
      messagesPatch?: MessagePatch;
    })
  | (Omit<ModelDiagnostic, 'type'> & { type: 'diagnostic' } & Pick<SessionEntry, 'id' | 'seq' | 'parentId'>);

const auditProjection = defineProjection({
  source: 'log',
  initial: () => new Map<string, AuditEntry>(),
  apply(entries, entry, log) {
    const record = auditRecord(entry);
    if (!record) return;
    if (record.type === 'model-audit/diagnostic') {
      const { id, seq, parentId } = entry;
      entries.set(id, { ...record, type: 'diagnostic', id, seq, parentId });
      return;
    }
    if (entry.type !== 'plugin-record' || !entry.key) return;
    const request = modelRecord(log.entry(entry.key));
    if (request?.type === 'model-request')
      entries.set(request.id, {
        ...request,
        ...(record.messagesPatch ? { messagesPatch: record.messagesPatch } : {}),
      });
  },
  view: (entries) => entries,
});

export function modelAuditEntries(log: SessionLogReader) {
  return [...auditProjection(log).values()];
}

export function requestSnapshot(log: SessionLogReader, id: string) {
  const entry = auditProjection(log).get(id);
  if (entry?.type !== 'model-request') throw new Error('Model request not found');
  const { request, parentId, messagesPatch } = entry;
  const messages = modelMessages(log, parentId);
  if (messagesPatch) applyMessagePatch(messages, messagesPatch);
  const snapshot = { ...requestSettings(log, request), messages };
  validateRequestSnapshot(snapshot);
  return snapshot;
}

export default {
  inject: ['harnessSessions'],
  apply(ctx) {
    ctx.on('runs/model-observed', (id, observation) => {
      if (observation.type === 'diagnostic') {
        const data: ModelDiagnostic = {
          type: 'model-audit/diagnostic',
          code: observation.code,
          message: observation.message,
        };
        return { data };
      }
      const { entry, snapshot } = observation;
      const base = ctx.harnessSessions.inspectLog(id, (log) => modelMessages(log, entry.parentId));
      const messagesPatch = messagePatch(base, snapshot.messages);
      const data: AuditedRequest = {
        type: 'model-audit/request-replay',
        ...(messagesPatch ? { messagesPatch } : {}),
      };
      return { key: entry.id, data };
    });
  },
} satisfies Plugin.Object;
