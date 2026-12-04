import type { SessionSummary } from '../../shared/api.ts';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';
import type { ConversationPermission } from '@mini-harness/runs/permissions';
import type { Selection } from '../selection.ts';

export interface SessionsData {
  get(): readonly SessionSummary[];
  subscribe(listener: () => void, signal: AbortSignal): void;
  create(workspaceId: string): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
  permission(id: string, signal: AbortSignal): Promise<ConversationPermission>;
  setPermission(id: string, permission: ConversationPermission): Promise<void>;
  remove(ids: string[]): Promise<void>;
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult[]>;
  export(ids: string[], signal: AbortSignal): Promise<Blob>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSessions: SessionsData;
    miniSelection: Selection;
  }
}
