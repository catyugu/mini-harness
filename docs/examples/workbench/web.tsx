import type { Context } from 'mini-harness/cordis';
import type { ComposerDraft } from 'mini-harness/conversation/composer';
import type { SessionState } from 'mini-harness/conversation/session-data';
import type {} from 'mini-harness/conversation/selection';
import type {} from 'mini-harness/locale';
import { Button } from 'mini-harness/ui-components';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from 'mini-harness/ui-slots';
import type { Observable } from 'mini-harness/ui-runtime/observable';

declare module 'mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-workbench': 'title' | 'input' | 'send';
  }
}
export const inject = ['miniSlots', 'miniComposer', 'miniSessions', 'miniSelection', 'locale'];
function Workbench({
  useDraft,
  useSession,
  send,
  setText,
  t,
}: SlotViewProps<'root'> &
  PropsLocale<'example-workbench'> & {
    useDraft: SnapshotSelector<Readonly<ComposerDraft>>;
    useSession: SnapshotSelector<Readonly<SessionState> | undefined>;
    send(source: HTMLFormElement): void;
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
          send(event.currentTarget);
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
  ctx.locale.register('example-workbench', {
    en: { title: 'Example workbench', input: 'Workbench input', send: 'Send' },
    zh: { title: '示例工作台', input: '工作台输入', send: '发送' },
  });
  const { miniComposer: composer, miniSessions: sessions } = ctx;
  ctx.miniSlots.register(
    'root',
    ctx.miniSlots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { draft: composer, session: sessions.current },
        send: (source: HTMLFormElement) => void composer.send(source),
        setText: (text: string) => composer.setText(text),
      }),
      'example-workbench',
    )(Workbench),
    { priority: 10 },
  );
}
