import {
  defineRemoteService,
  endpoint,
  Type,
  type Static,
  type Remote,
} from '@mini-harness/transport/endpoint';

export const ConversationPermissionSchema = Type.Enum(['normal', 'readOnly']);
export type ConversationPermission = Static<typeof ConversationPermissionSchema>;

/** A derived UI mode; inherited restriction is never persisted. */
export type EffectivePermission = Static<typeof EffectivePermissionSchema>;
export const EffectivePermissionSchema = Type.Union([
  ConversationPermissionSchema,
  Type.Literal('inheritedReadOnly'),
]);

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

export const permissionRemote = defineRemoteService('remote.tool-policy', {
  read: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/permissions',
    input: Type.Object({ id: Type.String() }),
    output: EffectivePermissionSchema,
  }),
  write: endpoint({
    method: 'PATCH',
    path: '/api/sessions/:id/permissions',
    input: Type.Object({ id: Type.String(), mode: ConversationPermissionSchema }),
    output: EffectivePermissionSchema,
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.tool-policy': Remote.Client<typeof permissionRemote>;
  }
}
