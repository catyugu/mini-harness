import type {} from '@catyugu/mini-harness/session-selection/client';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ComposerDraft } from '@catyugu/mini-harness/conversation-composer/client';
import type { SessionState } from '@catyugu/mini-harness/client-sessions/client';
import type { LocaleService } from '@catyugu/mini-harness/client-locale';
import { Button } from '@catyugu/mini-harness/ui-primitives';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from '@catyugu/mini-harness/ui-slots';
import { en, zh } from './workbench-locale.ts';

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-workbench': keyof typeof en;
  }
}
export const inject = ['miniSlots', 'miniComposer', 'miniSessions', 'miniSelection', 'locale'];
function Workbench({
  useDraft,
  useSession,
  send,
  setText,
  t,
}: SlotViewProps &
  PropsLocale<'example-workbench'> & {
    useDraft: SnapshotSelector<Readonly<ComposerDraft>>;
    useSession: SnapshotSelector<Readonly<SessionState> | undefined>;
    send(): void;
    setText(text: string): void;
  }) {
  const text = useDraft((draft) => draft.text);
  const history = useSession((session) => session?.data);
  return (
    <main>
      <h1>{t('title')}</h1>
      <div>
        {history?.timeline.map(
          (entry) =>
            entry.type === 'message' && (
              <p key={entry.id}>
                {entry.role === 'user'
                  ? entry.text
                  : entry.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ')}
              </p>
            ),
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          aria-label={t('input')}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
        <Button type="submit">{t('send')}</Button>
      </form>
    </main>
  );
}
export function apply(ctx: Context) {
  const locale: LocaleService = ctx.locale;
  locale.register('example-workbench', { en, zh });
  const { miniComposer: composer, miniSelection: selection } = ctx;
  ctx.miniSlots.inject('app.root', () =>
    ctx.miniSlots.register(
      {
        name: 'app.root',
        key: 'workbench',
        priority: -1,
        inject: () => ({
          hooks: { draft: composer, session: selection.current },
          send: () => void composer.send(),
          setText: (text: string) => composer.setText(text),
        }),
        locale: 'example-workbench',
      },
      Workbench,
    ),
  );
}
