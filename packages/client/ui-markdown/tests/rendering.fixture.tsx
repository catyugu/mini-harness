import { Context } from 'mini-harness/cordis';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import slotsPlugin from '@mini-harness/ui-slots/plugin/ui-slots/client';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { MarkdownFenceProps } from '../src/browser/api.ts';
import { bindMarkdown, en, zh } from '../src/browser/view.tsx';

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'markdown.fixture.fence': { kind: 'hoc'; scope: 'session'; props: Omit<MarkdownFenceProps, 'children'> };
  }
}
interface Fixture {
  append(text: string): Promise<void>;
  reset(): Promise<void>;
  render(text: string): Promise<void>;
  translate(): Promise<void>;
  dispose(): Promise<void>;
  subscriptions(): number;
}
declare global {
  interface Window {
    markdownFixture: Fixture;
  }
}
const settle = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
async function start() {
  const ctx = new Context();
  await ctx.plugin(slotsPlugin);
  let text = '',
    streaming = true,
    revision = Symbol(),
    localeRevision = 0,
    language: 'en' | 'zh' = 'en',
    subscriptions = 0;
  const changes = createNotifier(ctx.fiber.signal);
  const localeChanges = createNotifier(ctx.fiber.signal);
  let snapshot = { text, streaming, revision };
  let localeSnapshot = { revision: localeRevision };
  const source = { getSnapshot: () => snapshot, subscribe: changes.subscribe };
  const slots = ctx.miniSlots;
  slots.installLocale({
    getSnapshot: () => localeSnapshot,
    subscribe(listener) {
      subscriptions++;
      const release = localeChanges.subscribe(listener);
      return () => {
        subscriptions--;
        release();
      };
    },
    bind: () => (key: string) => ({ ...en, ...(language === 'zh' ? zh : {}) })[key as keyof typeof en] ?? key,
    resolveText: (value) => (typeof value === 'string' ? value : (value[language] ?? value.en)),
    formatError: String,
  });
  function Fence({ code, language, children }: MarkdownFenceProps) {
    return (
      <Slot
        name="markdown.fixture.fence"
        scope={{ kind: 'session', sessionId: 'markdown' }}
        owner={{ code, language }}
      >
        {children}
      </Slot>
    );
  }
  const Markdown = bindMarkdown(slots);
  slots.register(
    'markdown.fixture.fence',
    ({ language, children }) => <figure data-fence-language={language}>{children}</figure>,
    { id: 'fence-wrapper' },
  );
  slots.register(
    'root',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({ hooks: { source } }),
      'common',
    )(({ useSource }) => {
      const value = useSource((value) => value);
      return (
        <>
          <section id="markdown-main">
            <Markdown {...value} Fence={Fence} />
          </section>
          <section id="markdown-localized">
            <Markdown text={'```\ncode\n```\n\n| A |\n|---|\n| B |'} />
          </section>
          <section id="markdown-caller-labels">
            <Markdown text={'```\ncode\n```\n\n| A |\n|---|\n| B |'} labels={{ copy: 'Copy reasoning' }} />
          </section>
        </>
      );
    }),
    { children: { 'markdown.fixture.fence': { kind: 'hoc', scope: 'session' } } },
  );
  async function publish() {
    snapshot = { text, streaming, revision };
    changes.notify();
    await settle();
  }
  window.markdownFixture = {
    async append(chunk) {
      text += chunk;
      streaming = true;
      await publish();
    },
    async reset() {
      text = '';
      revision = Symbol();
      await publish();
    },
    async render(value) {
      text = value;
      streaming = false;
      await publish();
    },
    async translate() {
      language = 'zh';
      localeSnapshot = { revision: ++localeRevision };
      localeChanges.notify();
      await settle();
    },
    dispose: () => ctx.fiber.dispose(),
    subscriptions: () => subscriptions,
  };
  ctx.emit('loader/settled');
}
void start();
