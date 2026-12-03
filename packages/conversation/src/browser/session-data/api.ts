import type { SessionSummary } from '../../shared/api.ts';
import type {
  ConversationPermission,
  SessionRecord,
  SessionSearchResult,
} from '@mini-harness/sessions/identity';
import type { Selection } from '../selection.ts';

export interface SessionsData {
  get(): readonly SessionSummary[];
  subscribe(listener: () => void, signal: AbortSignal): void;
  create(workspaceId: string, permission: ConversationPermission): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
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
