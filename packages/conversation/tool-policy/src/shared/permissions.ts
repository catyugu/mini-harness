export type ConversationPermission = 'normal' | 'readOnly';

export interface ConversationPermissions {
  get(sessionId: string): ConversationPermission;
  set(sessionId: string, permission: ConversationPermission): void;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/permission-changed'(sessionId: string, effectiveMode: ConversationPermission): void;
  }
  interface Context {
    harnessConversationPermissions: ConversationPermissions;
  }
}
