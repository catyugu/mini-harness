export type ConversationPermission = 'normal' | 'readOnly';

/** A derived UI mode; inherited restriction is never persisted. */
export type EffectivePermission = ConversationPermission | 'inheritedReadOnly';

export interface ConversationPermissions {
  get(sessionId: string): ConversationPermission;
  effective(sessionId: string): EffectivePermission;
  set(sessionId: string, permission: ConversationPermission): void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'conversation/permission-changed'(sessionId: string, effectiveMode: ConversationPermission): void;
  }
  interface Context {
    harnessConversationPermissions: ConversationPermissions;
  }
}
