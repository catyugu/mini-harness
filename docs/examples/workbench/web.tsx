import type { Context } from 'mini-harness/cordis';
import type { ComposerDraft } from 'mini-harness/conversation/composer';
import type { ClientSession, SessionState } from 'mini-harness/conversation/session-data';
import type {} from 'mini-harness/conversation/selection';
import type {} from 'mini-harness/locale';
import { Button } from 'mini-harness/ui-components';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from 'mini-harness/ui-slots';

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
}: SlotViewProps &
  PropsLocale<'example-workbench'> & {
    useDraft: SnapshotSelector<Readonly<ComposerDraft>>;
    useSession: SnapshotSelector<Readonly<SessionState> | undefined>;
    send(): void;
    setText(text: string): void;
  }) {
  const text = useDraft((draft) => draft.text);
  const history = useSession((session) => session?.history);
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
  ctx.locale.register('example-workbench', {
    en: { title: 'Example workbench', input: 'Workbench input', send: 'Send' },
    zh: { title: '示例工作台', input: '工作台输入', send: '发送' },
  });
  const { miniComposer: composer, miniSelection: selection, miniSessions: sessions } = ctx;
  let current: ClientSession | undefined;
  let visit = new AbortController();
  let detach = () => {};
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const select = () => {
    detach();
    visit.abort();
    visit = new AbortController();
    const id = selection.activeConversation;
    current = id ? sessions.acquire(id, AbortSignal.any([ctx.fiber.signal, visit.signal])) : undefined;
    detach = current?.subscribe(notify) ?? (() => {});
    notify();
  };
  ctx.on('selection/changed', select);
  ctx.effect(() => () => {
    detach();
    visit.abort();
    listeners.clear();
  });
  select();
  const session = {
    getSnapshot: () => current?.getSnapshot(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  ctx.miniSlots.register(
    'app.root',
    ctx.miniSlots.bind(
      (_: SlotViewProps) => ({
        hooks: { draft: composer, session },
        send: () => void composer.send(),
        setText: (text: string) => composer.setText(text),
      }),
      Workbench,
      'example-workbench',
    ),
    { key: 'layout' },
  );
}
