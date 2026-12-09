export type ConversationPermission = 'normal' | 'readOnly';

/** A derived UI mode; inherited restriction is never persisted. */
export type EffectivePermission = ConversationPermission | 'inheritedReadOnly';

export interface ConversationPermissions {
  /** Local persisted preference, independent of ancestor restrictions. */
  get(sessionId: string): ConversationPermission;
  effective(sessionId: string): EffectivePermission;
  /** Set the local preference; this cannot override an ancestor's restriction. */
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
