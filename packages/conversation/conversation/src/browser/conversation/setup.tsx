import type { Context } from 'mini-harness/cordis';
import { Icon } from '@mini-harness/ui-components';
import { mountConversationLayout } from './view.ts';
import { registerComposer } from './composer-view.ts';
import { registerHistory } from './history.ts';
import { registerAttachments } from './attachment-input.ts';
import { registerNavigation } from '../navigation/setup.ts';
import { registerWorkspaceBadges } from '../workspace/setup.ts';

const setup = (ctx: Context) => {
  const { miniSelection: state, miniLayout: layout, miniPages: pages } = ctx;
  mountConversationLayout(ctx, ctx.miniRunProjection);
  registerComposer(ctx);
  registerHistory(ctx);
  registerAttachments(ctx);
  registerNavigation(ctx);
  registerWorkspaceBadges(ctx);
  function focusDraft() {
    layout.closeDrawer();
    ctx.emit('composer/focus');
  }
  ctx.miniSlots.register(
    'sidebar.primary',
    <button
      type="button"
      className="ui-button ui-nav-action"
      aria-label="New conversation"
      onClick={() => {
        pages.open();
        state.clearConversation();
        focusDraft();
      }}
    >
      <span>
        <Icon name="plus" />
      </span>
      <span className="ui-nav-label ui-truncate">New conversation</span>
    </button>,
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
