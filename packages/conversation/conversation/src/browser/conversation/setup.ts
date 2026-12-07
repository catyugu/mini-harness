import type { Context } from 'mini-harness/cordis';
import { mountConversationLayout } from './view.ts';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const { miniSelection: state, miniLayout: layout, miniPages: pages } = ctx;
  mountConversationLayout(ctx, ctx.miniRunProjection);
  function focusDraft() {
    layout.closeDrawer();
    state.dispatchEvent(new Event('focus-composer'));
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
  state.addEventListener(
    'open',
    () => {
      pages.open();
      layout.closeDrawer();
    },
    { signal },
  );
  state.addEventListener('draft', focusDraft, { signal });
};

export default {
  inject: [
    'miniSelection',
    'harnessBrowser',
    'miniLayout',
    'miniPages',
    'miniHeader',
    'miniRunProjection',
    'miniSlots',
  ],
  apply: setup,
};
