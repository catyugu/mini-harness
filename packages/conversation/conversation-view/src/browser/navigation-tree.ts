import type { SessionSummary } from '@mini-harness/conversation-stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces';

function workspacePath(path: string) {
  return /^(?:[a-z]:|\\\\)/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path;
}

export function workspaceTree(workspaces: readonly WorkspaceRecord[]) {
  const byPath = new Map<string, string>();
  for (const { id, path } of workspaces) {
    const normalized = workspacePath(path);
    if (!byPath.has(normalized)) byPath.set(normalized, id);
  }
  const parents = new Map<string, string>();
  const labels = new Map<string, number>();
  const children = new Map<string | undefined, WorkspaceRecord[]>();
  for (const record of workspaces) {
    const path = workspacePath(record.path);
    let parent: string | undefined;
    for (let end = path.length; (end = path.lastIndexOf('/', end - 1)) >= 0; ) {
      const directory = byPath.get(path.slice(0, end + 1));
      const ancestor = directory !== record.id && directory ? directory : byPath.get(path.slice(0, end));
      if (ancestor && ancestor !== record.id) {
        parents.set(record.id, (parent = ancestor));
        break;
      }
      if (!end) break;
    }
    const group = children.get(parent) ?? [];
    group.push(record);
    children.set(parent, group);
    labels.set(record.name, (labels.get(record.name) ?? 0) + 1);
  }
  return { parents, children, labels };
}

export function groupSessions(sessions: readonly SessionSummary[]) {
  const grouped = new Map<string | null, SessionSummary[]>();
  for (const session of sessions) {
    const group = grouped.get(session.workspaceId) ?? [];
    group.push(session);
    grouped.set(session.workspaceId, group);
  }
  return grouped;
}

export function sessionHierarchy(
  sessions: readonly SessionSummary[],
  query: string,
  matches?: { has(id: string): boolean },
) {
  const byId = new Map(sessions.map((item) => [item.id, item]));
  const included = new Set<string>();
  for (const item of sessions)
    if (!query || item.title.toLowerCase().includes(query) || matches?.has(item.id)) {
      for (let id: string | null = item.id; id && !included.has(id); id = byId.get(id)?.ownerId ?? null)
        included.add(id);
    }
  const visible = sessions.filter((item) => included.has(item.id));
  const children = new Map<string | null, SessionSummary[]>();
  for (const item of visible) {
    const parent = item.ownerId && byId.has(item.ownerId) ? item.ownerId : null;
    const group = children.get(parent) ?? [];
    group.push(item);
    children.set(parent, group);
  }

  return { children, visible };
}
