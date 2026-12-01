import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { Conversation } from '../shared/api.ts';

export interface ConversationStatus {
  label: string;
  title: string;
  tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success';
}

export interface ConversationStatusSource {
  read(id: string): ConversationStatus | undefined;
  subscribe(listener: () => void, signal: AbortSignal): void;
}

export interface ConversationBrowserPort {
  status(id: string): ConversationStatus[];
  registerStatus(source: ConversationStatusSource): () => void;
  onStatusChange(listener: () => void, signal: AbortSignal): void;
  workspaceRecord(id: string): WorkspaceRecord | undefined;
  openConversation(id: string): void;
  workspace(): { workspaceId: string; sessionId?: string } | undefined;
  session(id?: string): Conversation | undefined;
  onConversationChange(listener: () => void, signal: AbortSignal): void;
  report(error: Error): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessBrowser: ConversationBrowserPort;
  }
}
