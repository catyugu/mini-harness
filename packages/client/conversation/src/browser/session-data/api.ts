import type { SessionSummary } from '@mini-harness/conversation-controller/types';
import type { SessionRecord, SessionSearchResult } from '@mini-harness/sessions/identity';

export interface SessionsData {
  get(): readonly SessionSummary[];
  find(id: string | undefined): SessionSummary | undefined;
  refresh(id: string): Promise<void>;
  readAttachment(sessionId: string, attachmentId: string, signal: AbortSignal): Promise<string>;
  subscribe(listener: () => void, signal: AbortSignal): () => void;
  create(workspaceId: string, options: Record<string, unknown>): Promise<SessionRecord>;
  rename(id: string, title: string): Promise<void>;
  remove(ids: string[]): Promise<void>;
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult[]>;
  export(ids: string[], signal: AbortSignal): Promise<Blob>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSessions: SessionsData;
  }
}
