export type ConversationPermission = 'standard' | 'readOnly' | 'fullAccess';

export interface ConversationPermissions {
  get(sessionId: string): ConversationPermission;
  set(sessionId: string, permission: ConversationPermission): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessConversationPermissions: ConversationPermissions;
  }
}
