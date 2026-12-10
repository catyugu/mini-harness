import './style.css';
import { registerPermissionsView } from './permissions-view.tsx';
import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy/permissions';
import {
  conversationMode,
  type ConversationMode,
} from '@mini-harness/client-conversation/browser/conversation-mode';

export type PermissionsData = ConversationMode<ConversationPermission, EffectivePermission>;

declare module 'mini-harness/cordis' {
  interface Context {
    miniPermissions: PermissionsData;
  }
}

export default {
  inject: ['miniSelection', 'miniProjections'],
  provide: ['miniPermissions'],
  apply(ctx: Context) {
    ctx.provide(
      'miniPermissions',
      conversationMode<ConversationPermission, EffectivePermission>(
        ctx,
        'permissions',
        'conversation-permissions',
        () => 'normal',
      ),
    );
    ctx.inject(['miniSlots'], registerPermissionsView);
  },
};
