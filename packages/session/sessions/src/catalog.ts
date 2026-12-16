import type { WorkspacePort } from '@mini-harness/workspaces';
import { entryIdPattern } from './log-api.ts';
import { sessionCatalogVersion, type SessionCatalog, type SessionRecord } from './persistence.ts';

const validSessionId = /^[a-f0-9-]{36}$/i;

export function validateCatalog(catalog: SessionCatalog, workspaces?: WorkspacePort) {
  if (!catalog || !Array.isArray(catalog.sessions)) throw new Error('Invalid conversation index');
  if (catalog.version !== sessionCatalogVersion) throw new Error('Unsupported conversation catalog version');
  const { sessions, pendingCleanup } = catalog;
  if (pendingCleanup !== undefined && !Array.isArray(pendingCleanup))
    throw new Error('Invalid session cleanup journal');
  const workspaceIds = workspaces && new Set(workspaces.list().map(({ id }) => id));
  const records = new Map<string, SessionRecord>();
  for (const record of sessions) {
    if (
      !record ||
      typeof record.id !== 'string' ||
      !validSessionId.test(record.id) ||
      records.has(record.id) ||
      (record.workspaceId !== null && typeof record.workspaceId !== 'string') ||
      (record.ownerId !== null &&
        (typeof record.ownerId !== 'string' || !validSessionId.test(record.ownerId))) ||
      typeof record.title !== 'string' ||
      !['auto', 'manual'].includes(record.titleSource) ||
      typeof record.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(record.createdAt))
    )
      throw new Error('Invalid conversation index');
    const { origin } = record;
    if (
      origin !== null &&
      (!origin ||
        typeof origin.sessionId !== 'string' ||
        !validSessionId.test(origin.sessionId) ||
        origin.sessionId === record.id ||
        (origin.entryId !== null &&
          (typeof origin.entryId !== 'string' || !entryIdPattern.test(origin.entryId))))
    )
      throw new Error('Invalid conversation origin');
    if (record.workspaceId !== null && workspaceIds && !workspaceIds.has(record.workspaceId))
      throw new Error('Conversation refers to an unknown workspace');
    records.set(record.id, record);
  }
  const pendingIds = new Set<string>();
  for (const item of pendingCleanup ?? []) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !validSessionId.test(item.id) ||
      (item.workspaceId !== null && typeof item.workspaceId !== 'string') ||
      pendingIds.has(item.id) ||
      records.has(item.id)
    )
      throw new Error('Invalid session cleanup journal');
    pendingIds.add(item.id);
  }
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
