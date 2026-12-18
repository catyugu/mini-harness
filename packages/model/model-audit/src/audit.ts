import { defineProjection } from '@mini-harness/session-projection';
import { modelMessages } from '@mini-harness/model-context';
import { contentDelta, applyContentDelta, type ContentDelta } from '@mini-harness/string-delta';
import { isDeepStrictEqual } from 'node:util';
import { validateRequestSnapshot, type NativeMessage } from '@mini-harness/llm';
import type { Plugin } from '@mini-harness/cordis';
import { modelRecord, requestSettings } from '@mini-harness/model-request-history';
import { type SessionEntry, type SessionLogReader } from '@mini-harness/session-log';

interface AuditedRequest {
  type: 'model-audit/request-replay';
  messagesPatch?: ReplayPatch;
}

interface ModelDiagnostic {
  type: 'model-audit/diagnostic';
  code: 'invalid-tool-calls';
  message: NativeMessage;
}

type ReplayPatch = { length: number; changes: [number, ContentDelta][] };

function messagePatch(base: NativeMessage[], actual: NativeMessage[]): ReplayPatch | undefined {
  const changes: ReplayPatch['changes'] = [];
  actual.forEach((message, index) => {
    if (isDeepStrictEqual(base[index], message)) return;
    const delta = contentDelta(JSON.stringify(base[index]) ?? '', JSON.stringify(message));
    if (delta) changes.push([index, delta]);
  });
  if (changes.length || base.length !== actual.length) return { length: actual.length, changes };
}

type AuditEntry =
  | (Extract<NonNullable<ReturnType<typeof modelRecord>>, { type: 'model-request' }> & {
      messagesPatch?: ReplayPatch;
    })
  | (Omit<ModelDiagnostic, 'type'> & { type: 'diagnostic' } & Pick<SessionEntry, 'id' | 'seq' | 'parentId'>);

const auditProjection = defineProjection({
  source: 'log',
  initial: () => new Map<string, AuditEntry>(),
  apply(entries, entry, log) {
    if (
      entry.type !== 'plugin-record' ||
      entry.category !== 'execution' ||
      !entry.namespace.startsWith('plugin:')
    )
      return;
    const record = entry.data as AuditedRequest | ModelDiagnostic | undefined;
    if (!record) return;
    if (record.type === 'model-audit/diagnostic') {
      const { id, seq, parentId } = entry;
      entries.set(id, { ...record, type: 'diagnostic', id, seq, parentId });
      return;
    }
    if (record.type !== 'model-audit/request-replay' || !entry.key) return;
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
  if (messagesPatch) {
    messages.length = messagesPatch.length;
    for (const [index, delta] of messagesPatch.changes)
      messages[index] = JSON.parse(applyContentDelta(JSON.stringify(messages[index]) ?? '', delta));
  }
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
