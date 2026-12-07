import type { Context } from 'mini-harness/cordis';
import { mountConversationLayout } from './view.ts';
import { registerComposer } from './composer-view.ts';
import { registerHistory } from './history.ts';
import { registerAttachments } from './attachment-input.ts';
import { registerNavigation } from '../navigation/setup.ts';
import { registerWorkspaceBadges } from '../workspace/setup.ts';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const { miniSelection: state, miniLayout: layout, miniPages: pages } = ctx;
  mountConversationLayout(ctx, ctx.miniRunProjection);
  registerComposer(ctx);
  registerHistory(ctx);
  registerAttachments(ctx);
  registerNavigation(ctx);
  registerWorkspaceBadges(ctx);
  function focusDraft() {
    layout.closeDrawer();
    window.dispatchEvent(new Event('mini-harness:focus-composer'));
  }
  ctx.effect(() =>
    ctx.miniSlots.register(
      'sidebar.primary',
      (signal) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ui-button ui-nav-action';
        button.setAttribute('aria-label', 'New conversation');
        button.innerHTML =
          '<span data-icon="plus"></span><span class="ui-nav-label ui-truncate">New conversation</span>';
        button.addEventListener(
          'click',
          () => {
            pages.open();
            state.clearConversation();
            focusDraft();
          },
          { signal },
        );
        return button;
      },
      { key: 'new-conversation', order: -1 },
    ),
  );
  let active = state.activeConversation;
  state.subscribe(() => {
    if (state.activeConversation === active) return;
    active = state.activeConversation;
    if (active) {
      pages.open();
      layout.closeDrawer();
    }
  }, signal);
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
    'miniPrimitives',
    'miniWorkspaces',
    'miniDialogs',
  ],
  apply: setup,
};
