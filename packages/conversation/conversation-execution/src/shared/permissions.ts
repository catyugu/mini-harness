import type { PluginRecord } from '@mini-harness/sessions/log-api';

export type ConversationPermission = 'standard' | 'readOnly' | 'fullAccess';

export interface ConversationPermissions {
  get(sessionId: string): ConversationPermission;
  effective(sessionId: string): ConversationPermission;
  record(permission: ConversationPermission): PluginRecord<ConversationPermission>;
  set(sessionId: string, permission: ConversationPermission): void;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/permission-changed'(sessionId: string): void;
  }
  interface Context {
    harnessConversationPermissions: ConversationPermissions;
  }
}
