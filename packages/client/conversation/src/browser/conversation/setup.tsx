import './style.css';
import '../navigation/style.css';
import '../workspace/style.css';
import { Button, Icon } from '@mini-harness/ui-components';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import { mountConversationLayout } from './view.tsx';
import { registerComposer } from './composer-view.tsx';
import { registerHistory } from './history.tsx';
import { registerNavigation } from '../navigation/setup.ts';
import { registerWorkspaceBadges } from '../workspace/setup.tsx';

const setup = (ctx: Context) => {
  const { miniSelection: state, miniLayout: layout, miniPages: pages } = ctx;
  mountConversationLayout(ctx);
  registerComposer(ctx);
  registerHistory(ctx);
  registerNavigation(ctx);
  registerWorkspaceBadges(ctx);
  function focusDraft() {
    layout.closeDrawer();
    ctx.emit('composer/focus');
  }
  ctx.miniSlots.register(
    'sidebar.primary',
    ctx.miniSlots.bind(
      (_owner: SlotViewProps) => ({
        newConversation() {
          pages.open();
          state.clearConversation();
          focusDraft();
        },
      }),
      function NewConversation({ signal, newConversation, t }) {
        return (
          <Button
            className="ui-nav-action"
            aria-label={t('newConversation')}
            onClick={() => {
              if (signal.aborted) return;
              newConversation();
            }}
          >
            <Icon name="plus" />
            <span className="ui-nav-label ui-truncate">{t('newConversation')}</span>
          </Button>
        );
      },
      'conversation',
    ),
    { key: 'new-conversation', order: -1 },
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
    'miniHeader',
    'miniSlots',
    'miniMarkdown',
    'miniComposer',
    'locale',
    'miniWorkspaces',
    'miniDialogs',
  ],
  apply: setup,
};
