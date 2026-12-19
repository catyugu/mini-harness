import type { Observable } from '@mini-harness/ui-runtime';
import type { ClientSession, SessionState } from '@mini-harness/client-sessions/client';

export interface SelectionState {
  workspaceId: string | undefined;
  sessionId: string | undefined;
}

export interface SelectionPort extends Observable<Readonly<SelectionState>> {
  readonly current: CurrentSession;
  readonly selectedWorkspace: string | undefined;
  readonly activeConversation: string | undefined;
  scope(): { workspaceId: string; sessionId: string | undefined } | undefined;
  selectWorkspace(id: string): void;
  selectConversation(id: string): void;
  removeConversations(ids: string[]): Promise<void>;
  newConversation(workspaceId?: string): void;
}

export interface CurrentSession {
  readonly identity: Observable<string | undefined>;
  readonly signal: AbortSignal;
  current(): ClientSession | undefined;
  getSnapshot(): Readonly<SessionState> | undefined;
  subscribe(listener: () => void): () => void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniSelection: SelectionPort;
  }
  interface Events {
    'selection/changed'(): void;
  }
}
