import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import type {} from '@mini-harness/client-conversation/browser/navigation-api';
import type {} from '@mini-harness/client-conversation/browser/selection';
import type {} from '@mini-harness/ui-layout/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button } from '@mini-harness/ui-components';

interface SessionChat {
  sessionId: string;
  title: string;
}
function sessionChat(data: unknown): SessionChat | undefined {
  if (typeof data !== 'object' || data === null || !('sessionId' in data) || !('title' in data)) return;
  if (typeof data.sessionId !== 'string' || !data.sessionId || typeof data.title !== 'string') return;
  return { sessionId: data.sessionId, title: data.title };
}

export function registerChats(ctx: Context) {
  const slots = ctx.miniSlots;
  const Conversation = slots.factory('conversation.content');
  function EmbeddedConversation({ workspaceId, scope, signal }: SlotProps<'sidechat.conversation'>) {
    return <Conversation workspaceId={workspaceId} scope={scope} signal={signal} hideChrome view="chat" />;
  }
  slots.registerFactory(
    'sidechat.content',
    function Sidechat({ workspaceId }) {
      return (
        <section className="ui-extension-chat" data-sidechat="">
          <Slot name="sidechat.conversation" owner={{ workspaceId }} />
        </section>
      );
    },
    {
      scope: 'session',
      slots: {},
      children: { 'sidechat.conversation': { kind: 'single', scope: 'session' } },
    },
  );
  slots.register('sidechat.conversation', EmbeddedConversation, { priority: -100 });
  slots.register('sidebar.chat.conversation', EmbeddedConversation, { priority: -100 });
  ctx.inject(['miniTabs', 'miniSelection'], (sidebar) => {
    const slots = sidebar.miniSlots;
    const tab = sidebar.miniTabs.register<SessionChat>('session-chat', {
      title: (data) => data.title,
      persistence: {
        save: (data) => ({ sessionId: data.sessionId, title: data.title }),
        restore: sessionChat,
      },
    });
    slots.register(
      'sidebar.right.pane.tab',
      function SidebarChat({ data, workspaceId }) {
        const chat = sessionChat(data);
        if (!chat) return null;
        return (
          <section className="ui-extension-chat" data-sidebar-chat="">
            <Slot
              name="sidebar.chat.conversation"
              scope={{ kind: 'session', sessionId: chat.sessionId }}
              owner={{ workspaceId }}
            />
          </section>
        );
      },
      {
        key: 'session-chat',
        children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } },
      },
    );
    slots.register(
      'sidebar.workspaces.session.menu.item',
      slots.bind(
        (owner: Observable<SlotProps<'sidebar.workspaces.session.menu.item'>>) => ({
          open() {
            const row = owner.getSnapshot();
            if (row.workspaceId === null) return;
            sidebar.miniSelection.selectWorkspace(row.workspaceId);
            tab.open({
              owner: row.workspaceId,
              key: row.sessionId,
              data: { sessionId: row.sessionId, title: row.title },
            });
            row.dismiss();
          },
        }),
        function OpenBeside({ workspaceId, open, t }) {
          if (workspaceId === null) return null;
          return (
            <Button variant="quiet" role="menuitem" onClick={open}>
              {t('openBeside')}
            </Button>
          );
        },
        'extension-hosts',
      ),
      { id: 'session-chat.open', order: 20 },
    );
  });
}
