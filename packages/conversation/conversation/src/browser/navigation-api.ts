import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { SessionSummary } from '../shared/api.ts';

export interface ConversationBrowserPort {
  workspaceRecord(id: string): WorkspaceRecord | undefined;
  openConversation(id: string): void;
  workspace(): { workspaceId: string; sessionId?: string } | undefined;
  session(id?: string): SessionSummary | undefined;
  onConversationChange(listener: () => void, signal: AbortSignal): void;
  /** Show a one-time operation message in the conversation. */
  report(message: string | Error): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessBrowser: ConversationBrowserPort;
    miniConversation: { activate(id: string, revealWorkspace?: boolean): Promise<boolean> };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'workspace.welcome': { kind: 'single' };
  }
}
