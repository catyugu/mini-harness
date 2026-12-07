import { registerPermissionsView } from './permissions-view.ts';
import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '../shared/permissions.ts';
import {
  conversationMode,
  type ConversationMode,
} from '@mini-harness/conversation/browser/conversation-mode';

export type PermissionsData = ConversationMode<ConversationPermission>;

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
      conversationMode<ConversationPermission>(ctx, 'permissions', 'conversation-permissions', 'normal'),
    );
    ctx.inject(['miniSlots'], registerPermissionsView);
  },
};
