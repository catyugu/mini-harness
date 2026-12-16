import { entryIdPattern } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export const sessionIdPattern = /^[a-f0-9-]{36}$/i;

export function validateSession(record: SessionRecord) {
  if (
    !record ||
    typeof record.id !== 'string' ||
    !sessionIdPattern.test(record.id) ||
    (record.workspaceId !== null && typeof record.workspaceId !== 'string') ||
    (record.ownerId !== null &&
      (typeof record.ownerId !== 'string' || !sessionIdPattern.test(record.ownerId))) ||
    typeof record.title !== 'string' ||
    !['auto', 'manual'].includes(record.titleSource) ||
    typeof record.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(record.createdAt))
  )
    throw new Error('Invalid conversation metadata');
  const { origin } = record;
  if (
    origin !== null &&
    (!origin ||
      typeof origin.sessionId !== 'string' ||
      !sessionIdPattern.test(origin.sessionId) ||
      origin.sessionId === record.id ||
      (origin.entryId !== null &&
        (typeof origin.entryId !== 'string' || !entryIdPattern.test(origin.entryId))))
  )
    throw new Error('Invalid conversation origin');
}

export function validateOwnership(sessions: readonly SessionRecord[]) {
  const records = new Map<string, SessionRecord>();
  for (const record of sessions) {
    validateSession(record);
    records.set(record.id, record);
  }
  if (records.size !== sessions.length) throw new Error('Duplicate conversation identity');
  for (const record of sessions) {
    const ancestors = new Set([record.id]);
    for (let item = record; item.ownerId; ) {
      const parent = records.get(item.ownerId);
      if (!parent || parent.workspaceId !== record.workspaceId || ancestors.has(parent.id))
        throw new Error('Invalid conversation ancestry');
      ancestors.add(parent.id);
      item = parent;
    }
  }
  return records;
}
