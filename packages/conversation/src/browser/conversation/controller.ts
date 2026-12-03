import type { Context } from 'mini-harness/cordis';
import { createRunProjection } from './run-projection.ts';

export function createConversationController(ctx: Context) {
  const { miniSelection: selection, harnessBrowser: browser } = ctx;
  const feedback = new EventTarget();
  let message: string | Error = '';
  const report = (next: string | Error) => {
    if (next === message) return;
    message = next;
    feedback.dispatchEvent(new Event('change'));
  };
  const projection = createRunProjection(ctx, report);
  const controller = {
    async activate(id: string, revealWorkspace = true) {
      const item = browser.session(id);
      if (!item) {
        report(new Error('Conversation not found'));
        return false;
      }
      projection.reset('loading');
      selection.selectConversation(id, item.workspaceId, revealWorkspace);
      report('Loading conversation…');
      return projection.refresh();
    },
    clear() {
      selection.clearConversation();
      projection.reset('idle');
      report('');
    },
  };
  return {
    controller,
    projection,
    report,
    feedback: {
      get: () => message,
      subscribe: (render: () => void, signal: AbortSignal) =>
        feedback.addEventListener('change', render, { signal }),
    },
  };
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniConversation: ReturnType<typeof createConversationController>['controller'];
  }
}
