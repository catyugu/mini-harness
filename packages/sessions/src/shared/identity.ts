export type ConversationPermission = 'standard' | 'readOnly' | 'fullAccess';

export interface SessionRecord {
  id: string;
  workspaceId: string | null;
  parentId: string | null;
  title: string;
  titleSource: 'auto' | 'manual';
  createdAt: string;
  permission?: ConversationPermission;
}

export interface SessionSearchResult {
  id: string;
  field: 'title' | 'message';
  snippet: string;
  match: [start: number, end: number];
}

declare module '@mini-harness/plugin-api/observations' {
  interface CapabilityObservations {
    'session-created': { type: 'session-created'; sessionId: string };
    'session-deleted': { type: 'session-deleted'; sessionId: string };
  }
}
