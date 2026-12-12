import type { Context } from '@catyugu/mini-harness/cordis';
import { exportSessions, sessionNavigation } from '../navigation.tsx';

export function registerNavigation(ctx: Context) {
  const t = ctx.locale.bind('conversation');
  const { miniSelection: state, miniSessions: sessions } = ctx;
  ctx.inject(['miniComposer'], (composer) => {
    composer.miniComposer.command({
      name: 'export',
      group: { en: 'Conversation', zh: '对话' },
      description: { en: 'Export the current conversation', zh: '导出当前对话' },
      run() {
        const id = state.activeConversation;
        if (!id) throw new Error(t('openToExport'));
        return exportSessions(sessions, [id], composer.fiber.signal);
      },
    });
  });
  sessionNavigation(ctx);
}
