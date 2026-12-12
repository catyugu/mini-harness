import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy';
import type { Observable, ResourceProvider } from '@mini-harness/ui-runtime';
import { setup } from './browser/setup.ts';

export interface PermissionsData {
  source: ResourceProvider<string, EffectivePermission>['source'];
  draft: Observable<ConversationPermission>;
  set(sessionId: string | undefined, mode: ConversationPermission): Promise<void>;
}
declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}

export default {
  inject: ['miniSelection', 'miniProjections', 'locale'],
  provide: ['miniPermissions'],
  apply: setup,
};
