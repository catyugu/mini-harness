import type { WorkspacePort } from '@mini-harness/workspaces/api';
import type { SessionCatalog, SessionRecord } from './persistence.ts';

const validSessionId = /^[a-f0-9-]{36}$/i;

export function validateCatalog(catalog: SessionCatalog, workspaces?: WorkspacePort) {
  if (!catalog || !Array.isArray(catalog.sessions)) throw new Error('Invalid conversation index');
  const { sessions, pendingDelete } = catalog;
  if (pendingDelete !== undefined && !Array.isArray(pendingDelete))
    throw new Error('Invalid deletion journal');
  const records = new Map<string, SessionRecord>();
  for (const record of sessions) {
    if (
      !record ||
      typeof record.id !== 'string' ||
      !validSessionId.test(record.id) ||
      records.has(record.id) ||
      (record.workspaceId !== null && typeof record.workspaceId !== 'string') ||
      (record.parentId !== null && typeof record.parentId !== 'string') ||
      typeof record.title !== 'string' ||
      !['auto', 'manual'].includes(record.titleSource) ||
      typeof record.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(record.createdAt))
    )
      throw new Error('Invalid conversation index');
    if (record.workspaceId !== null) workspaces?.get(record.workspaceId);
    records.set(record.id, record);
  }
  const pendingIds = new Set<string>();
  for (const item of pendingDelete ?? []) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !validSessionId.test(item.id) ||
      (item.workspaceId !== null && typeof item.workspaceId !== 'string') ||
      pendingIds.has(item.id) ||
      records.has(item.id)
    )
      throw new Error('Invalid deletion journal');
    pendingIds.add(item.id);
  }
  for (const record of sessions) {
    const ancestors = new Set([record.id]);
    for (let item = record; item.parentId; ) {
      const parent = records.get(item.parentId);
      if (!parent || parent.workspaceId !== record.workspaceId || ancestors.has(parent.id))
        throw new Error('Invalid conversation ancestry');
      ancestors.add(parent.id);
      item = parent;
    }
  }
}
