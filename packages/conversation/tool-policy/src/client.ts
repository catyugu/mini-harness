import type { ConversationPermission, EffectivePermission } from './index.ts';
import type { Observable, ResourceProvider } from '@mini-harness/ui-runtime';

export interface PermissionsData {
  source: ResourceProvider<string, EffectivePermission>['source'];
  draft: Observable<ConversationPermission>;
  set(sessionId: string | undefined, mode: ConversationPermission): Promise<void>;
}
declare module '@mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}
