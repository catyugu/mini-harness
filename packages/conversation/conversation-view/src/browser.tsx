import { en, zh } from './browser/locale.ts';
import css from './browser/style.module.css';
import { Button, Icon } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import type { PagesPort } from '@mini-harness/ui-layout';
import { mountConversationLayout } from './browser/conversation/view.tsx';
import { registerComposer } from './browser/conversation/composer-view.tsx';
import { registerHistory } from './browser/conversation/history.tsx';
import { registerNavigation } from './browser/navigation/navigation.ts';
import { registerWorkspaceBadges } from './browser/workspace/badges.tsx';

const setup = (ctx: Context) => {
  ctx.locale.register('conversation', { en, zh });
  const { miniSelection: state, miniLayout: layout } = ctx;
  const pages: PagesPort = ctx.miniPages;
  mountConversationLayout(ctx, registerComposer(ctx));
  registerHistory(ctx);
  registerNavigation(ctx);
  registerWorkspaceBadges(ctx);
  function focusDraft() {
    layout.closeDrawer();
    ctx.emit('composer/focus');
  }
  ctx.miniSlots.inject('sidebar.primary', () =>
    ctx.miniSlots.register(
      {
        name: 'sidebar.primary',
        id: 'new-conversation',
        order: -1,
        inject: () => ({
          newConversation() {
            pages.open();
            state.clearConversation();
            focusDraft();
          },
        }),
        locale: 'conversation',
      },
      function NewConversation({ signal, newConversation, t }) {
        return (
          <Button
            className={css['new-conversation']!}
            aria-label={t('newConversation')}
            onClick={() => {
              if (signal.aborted) return;
              newConversation();
            }}
          >
            <Icon name="plus" />
            <span>{t('newConversation')}</span>
          </Button>
        );
      },
    ),
  );
  let active = state.activeConversation;
  ctx.on('selection/changed', () => {
    if (state.activeConversation === active) return;
    active = state.activeConversation;
    if (active) {
      pages.open();
      layout.closeDrawer();
    }
  });
};

export default {
  inject: [
    'miniSelection',
    'miniSessions',
    'miniLayout',
    'miniPages',
    'miniSlots',
    'miniComposer',
    'locale',
    'miniWorkspaces',
    'miniDialogs',
  ],
  apply: setup,
};
