import { Button, Icon } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { mountConversationLayout } from './view.tsx';
import { registerComposer } from './composer-view.tsx';
import { registerHistory } from './history.tsx';
import { registerAttachments } from './attachment-input.tsx';
import { registerNavigation } from '../navigation/setup.ts';
import { registerWorkspaceBadges } from '../workspace/setup.tsx';

const setup = (ctx: Context) => {
  const { miniSelection: state, miniLayout: layout, miniPages: pages } = ctx;
  mountConversationLayout(ctx);
  registerComposer(ctx);
  registerHistory(ctx);
  registerAttachments(ctx);
  registerNavigation(ctx);
  registerWorkspaceBadges(ctx);
  function focusDraft() {
    layout.closeDrawer();
    ctx.emit('composer/focus');
  }
  ctx.miniSlots.registerView(
    'sidebar.primary',
    function NewConversation({ signal }) {
      return (
        <Button
          className="ui-nav-action"
          aria-label="New conversation"
          onClick={() => {
            if (signal.aborted) return;
            pages.open();
            state.clearConversation();
            focusDraft();
          }}
        >
          <Icon name="plus" />
          <span className="ui-nav-label ui-truncate">New conversation</span>
        </Button>
      );
    },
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
    'miniRunProjection',
    'miniSlots',
    'miniComposer',
    'miniMessages',
    'miniWorkspaces',
    'miniDialogs',
  ],
  apply: setup,
};
