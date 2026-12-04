import type { Context } from 'mini-harness/cordis';
import { createRunProjection } from './run-projection.ts';
import { MessageExtensions } from './message-extensions.ts';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const {
    miniSelection: state,
    harnessBrowser: browser,
    miniSessions: sessions,
    miniWorkspaces: workspaces,
  } = ctx;
  const projection = createRunProjection(ctx);
  let visit = state.signal;
  state.subscribe(() => {
    if (visit === state.signal) return;
    visit = state.signal;
    projection.reset(state.activeConversation ? 'loading' : 'idle');
  }, signal);
  async function activate(id: string, revealWorkspace = true) {
    const session = browser.session(id);
    if (!session) {
      browser.report(new Error('Conversation not found'));
      return false;
    }
    state.selectConversation(id, session.workspaceId, revealWorkspace);
    return projection.refresh();
  }
  ctx.provide('miniConversation', { activate });
  ctx.provide('miniRunProjection', projection);
  ctx.provide('miniMessages', new MessageExtensions());
  state.addEventListener(
    'open',
    (event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'string') void activate(event.detail);
    },
    { signal },
  );
  const clear = () => state.clearConversation();
  state.addEventListener('clear', clear, { signal });
  state.addEventListener('draft', clear, { signal });
  const initial = state.initialConversation(sessions.get(), workspaces.get());
  if (initial) void activate(initial.id, false);
  else clear();
};

export default {
  inject: ['miniSelection', 'harnessBrowser', 'miniSessions', 'miniWorkspaces', 'miniProjections'],
  provide: ['miniConversation', 'miniRunProjection', 'miniMessages'],
  apply: setup,
};
