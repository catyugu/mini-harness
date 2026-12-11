import { useState } from 'react';
import { Context, Service } from 'mini-harness/cordis';
import slotsPlugin from '@mini-harness/ui-slots/plugin/ui-slots/client';
import * as componentsPlugin from '@mini-harness/ui-components/plugin/ui-components/client';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotComponentProps, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en as common } from '@mini-harness/ui-slots/browser/common';
import type { MarkdownProps } from '@mini-harness/ui-markdown';
import type { SessionSnapshot, SessionSummary } from '@mini-harness/conversation/stream';
import type { ViewMessage } from '@mini-harness/conversation/message';
import type { SessionState, ClientSession } from '../src/browser/session-data/api.ts';
import type { ComposerModel } from '../src/browser/composer-api.ts';
import type { UserTextNode } from '../src/browser/history-api.tsx';
import { en } from '../src/browser/locale.ts';
import { mountConversationLayout } from '../src/browser/conversation/view.tsx';
import { registerComposer } from '../src/browser/conversation/composer-view.tsx';
import { createComposerModel } from '../src/browser/conversation/composer-model.ts';
import { registerHistory } from '../src/browser/conversation/history.tsx';

declare module '../src/browser/history-api.tsx' {
  interface UserTextDataMap {
    mention: { handle: string };
    orphan: { label: string };
    unsafe: { callback: () => void };
  }
}
export const invalidJsonNode: UserTextNode<'unsafe'> = {
  id: 'unsafe',
  start: 0,
  end: 1,
  data: {
    // @ts-expect-error business text payloads cannot carry executable values
    callback: () => {},
  },
};
declare module '../src/browser/conversation-api.ts' {
  interface ConversationFocusMap {
    item: { id: string };
  }
}
export function checkNativeChatKind(props: SlotProps<'conversation.chat.node', 'turn'>) {
  const kind: 'turn' = props.row.type;
  // @ts-expect-error an assistant turn has no user-input text field
  const text: string = props.row.text;
  return { kind, text };
}
interface Stats {
  acquired: string[];
  released: string[];
  asides: string[];
  asideReleases: string[];
  frames: number;
  frameReleases: number;
  gestures: string[];
  quote: string;
  menuAcquired: number;
  menuReleased: number;
}
interface Fixture {
  workspace(id: string): void;
  pendingInput(): void;
  turn(state: 'running' | 'completed' | 'record-only'): void;
  guidance(enabled: boolean): void;
  installMenuProbe(): void;
  removeMenuProbe(): void;
  mode(value: 'open' | 'disabled' | 'blocked'): void;
  reasoning(source: string): void;
  removeMention(): void;
  removeInteraction(): void;
  removeActivity(): void;
  removeBeta(): void;
  stats(): Stats;
  dispose(): Promise<void>;
}
declare global {
  interface Window {
    conversationSemantics: Fixture;
  }
}

async function start() {
  const ctx = new Context();
  await ctx.plugin(slotsPlugin);
  await ctx.plugin(componentsPlugin);
  const slots = ctx.miniSlots;
  const stats: Stats = {
    acquired: [],
    released: [],
    asides: [],
    asideReleases: [],
    frames: 0,
    frameReleases: 0,
    gestures: [],
    quote: '',
    menuAcquired: 0,
    menuReleased: 0,
  };
  function store<T>(initial: T) {
    let value = initial;
    const notifier = createNotifier(ctx.fiber.signal);
    return {
      getSnapshot: () => value,
      subscribe: notifier.subscribe,
      set(next: T) {
        value = next;
        notifier.notify();
      },
    };
  }
  const localeSnapshot = { active: 'en' as const, revision: 0 };
  const dictionary: Record<string, string> = { ...common, ...en };
  const locale = {
    getSnapshot: () => localeSnapshot,
    subscribe: () => () => {},
    register: () => () => {},
    bind: () => (key: string, values?: Readonly<Record<string, string | number>>) =>
      (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? key)),
    resolveText: (value: string | { en: string }) => (typeof value === 'string' ? value : value.en),
    formatError: String,
    async setLocale() {},
  };
  ctx.provide('locale', locale);
  slots.installLocale(locale);
  ctx.provide('miniMarkdown', {
    View: function Markdown({ text, className }: MarkdownProps) {
      return <div className={className ?? 'markdown'}>{text}</div>;
    },
  });
  const summaries: SessionSummary[] = ['one', 'two', 'empty'].map((id) => ({
    id,
    workspaceId: 'A',
    ownerId: null,
    origin: null,
    title: id,
    titleSource: 'manual',
    createdAt: '',
    updatedAt: '',
    waitingForUser: false,
  }));
  function user(id: string, text: string): Extract<ViewMessage, { role: 'user' }> {
    return {
      type: 'message',
      role: 'user',
      id,
      parentId: null,
      timestamp: 1,
      text,
      attachments: [],
      origin: { source: 'user' },
    };
  }
  const states = new Map(
    summaries.map((summary) => {
      let count = 2;
      if (summary.id === 'empty') count = 0;
      else if (summary.id === 'one') count = 16;
      const timeline = Array.from({ length: count }, (_, index) =>
        user(summary.id + index, 'Hello @alice ' + index + ' @"file.ts"'),
      );
      const data: SessionSnapshot = {
        epoch: summary.id,
        sequence: 0,
        leafId: timeline.at(-1)?.id ?? null,
        timeline,
        partial: '',
        records: [],
        queue: [],
        summary,
      };
      return [
        summary.id,
        store<SessionState>({
          data,
          partialId: Symbol(),
          connection: 'connected',
          operation: undefined,
          error: undefined,
        }),
      ] as const;
    }),
  );
  let nextMessage = 100;
  async function submit(id: string, input: { message: string }) {
    const source = states.get(id)!;
    const current = source.getSnapshot();
    const messageId = String(nextMessage++);
    source.set({
      ...current,
      data: {
        ...current.data!,
        leafId: messageId,
        timeline: [...current.data!.timeline, user(messageId, input.message)],
      },
    });
    return { messageId };
  }
  const selection = store<{ workspaceId: string | undefined; sessionId: string | undefined }>({
    workspaceId: 'A',
    sessionId: undefined,
  });
  ctx.provide('miniSelection', {
    ...selection,
    get activeConversation() {
      return selection.getSnapshot().sessionId;
    },
    get selectedWorkspace() {
      return selection.getSnapshot().workspaceId;
    },
    selectWorkspace(workspaceId: string) {
      selection.set({ workspaceId, sessionId: undefined });
    },
    selectConversation(sessionId: string) {
      selection.set({ workspaceId: 'A', sessionId });
    },
  });
  const workspaces = [
    { id: 'A', name: 'A', path: '/A' },
    { id: 'B', name: 'B', path: '/B' },
  ];
  ctx.provide('miniWorkspaces', {
    getSnapshot: () => workspaces,
    subscribe: () => () => {},
    find: (id: string) => workspaces.find((value) => value.id === id),
  });
  ctx.provide('miniSessions', {
    getSnapshot: () => summaries,
    subscribe: () => () => {},
    find: (id: string | undefined) => summaries.find((value) => value.id === id),
    current: { getSnapshot: () => undefined, current: () => undefined, signal: ctx.fiber.signal },
    acquire(id: string, signal: AbortSignal): ClientSession {
      return {
        id,
        signal,
        ...states.get(id)!,
        submit: (input) => submit(id, input),
        async retry() {},
        async cancel() {},
        async cancelQueue() {},
        async fork() {
          throw new Error('Unused fixture operation');
        },
      };
    },
    submit,
    markViewed() {},
  });
  const composer = createComposerModel(ctx);
  ctx.provide(
    'miniComposer',
    Service.track({
      ...composer,
      get identity() {
        return composer.identity;
      },
      forScope(
        scope: Parameters<typeof composer.forScope>[0],
        signal: AbortSignal,
        workspaceId?: string,
      ): ComposerModel {
        const model = composer.forScope(scope, signal, workspaceId);
        stats.acquired.push(model.identity);
        signal.addEventListener('abort', () => stats.released.push(model.identity), { once: true });
        return model;
      },
    }),
  );
  mountConversationLayout(ctx);
  registerComposer(ctx);
  registerHistory(ctx);
  slots.register(
    'conversation.chat.user.before',
    ({ message }) => <span data-durable-before={message.id} />,
    { id: 'fixture', select: () => true as const },
  );
  slots.register(
    'conversation.hero.frame',
    slots.bind((_owner: Observable<SlotComponentProps<'conversation.hero.frame'>>, signal) => {
      stats.frames++;
      signal.addEventListener('abort', () => stats.frameReleases++, { once: true });
      return {};
    }, 'conversation')(function Frame({ hero, children }) {
      return (
        <div data-frame="" data-hero={hero} style={{ display: 'contents' }}>
          {children}
        </div>
      );
    }),
    { id: 'fixture' },
  );
  slots.register(
    'conversation.chat.aside',
    slots.bind((owner: Observable<SlotProps<'conversation.chat.aside'>>, signal) => {
      const sessionId = owner.getSnapshot().scope.sessionId;
      stats.asides.push(sessionId);
      signal.addEventListener('abort', () => stats.asideReleases.push(sessionId), { once: true });
      return {};
    }, 'conversation')(function Aside({ scope }) {
      return (
        <aside aria-label={'Aside ' + scope.sessionId} style={{ position: 'absolute', right: 0, top: 0 }}>
          Fixed {scope.sessionId}
        </aside>
      );
    }),
    {},
  );
  slots.register(
    'conversation.view',
    function Alpha({ openView, scope }) {
      return (
        <div>
          Alpha {scope.sessionId}
          <button onClick={() => openView('beta', { kind: 'item', id: scope.sessionId })}>Focus beta</button>
        </div>
      );
    },
    { id: 'alpha', metadata: { title: 'Alpha' } },
  );
  const removeBeta = slots.register(
    'conversation.view',
    function Beta({ scope, viewRequest, completeViewRequest }) {
      return (
        <div>
          Beta {scope.sessionId}
          <p>{viewRequest?.focus.kind === 'item' ? viewRequest.focus.id : 'No focus'}</p>
          <button onClick={completeViewRequest}>Acknowledge focus</button>
        </div>
      );
    },
    { id: 'beta', metadata: { title: 'Beta', accepts: ['item'] } },
  );
  const removeMention = slots.register(
    'conversation.user.text.node',
    function Mention({ data, interactive }) {
      return interactive ? (
        <button data-mention="" type="button">
          Mention {data.handle}
        </button>
      ) : (
        <span data-mention="">Readonly {data.handle}</span>
      );
    },
    {
      key: 'mention',
      metadata: {
        match(source, from) {
          const start = source.indexOf('@alice', from);
          if (start < 0) return;
          return { id: 'mention', start, end: start + 6, data: { handle: 'alice' } };
        },
      },
    },
  );
  const removeInteraction = slots.register(
    'conversation.chat.text-interaction',
    function Quote({ readText, dismiss, clearSelection, scope, trigger }) {
      return (
        <div data-interaction-session={scope.sessionId}>
          <span>{trigger}</span>
          <button
            onClick={() => {
              stats.quote = scope.sessionId + ':' + readText();
              dismiss();
            }}
          >
            Quote selection
          </button>
          <button onClick={clearSelection}>Clear selection</button>
        </div>
      );
    },
    {
      key: 'quote',
      metadata: {
        onInteraction(request) {
          if (request.hasSelection || request.trigger === 'contextmenu') {
            stats.gestures.push(request.sessionId + ':' + request.trigger);
            request.preventDefault();
            request.open();
          }
        },
      },
    },
  );
  const removeActivity = slots.register(
    'conversation.input.activity',
    function Activity({ onActiveChange, locked }) {
      const [open, setOpen] = useState(false);
      return (
        <button
          type="button"
          disabled={locked}
          onClick={() => {
            setOpen(!open);
            onActiveChange(!open);
          }}
        >
          {open ? 'Collapse activity' : 'Expand activity'}
        </button>
      );
    },
    {},
  );
  slots.register(
    'conversation.input.model',
    function Model({ locked }) {
      return (
        <button type="button" disabled={locked}>
          Fixture model
        </button>
      );
    },
    {},
  );
  const guidance = store(true);
  slots.register('conversation.input.placeholder', () => <span>Caller guidance</span>, {
    id: 'fixture',
    source: guidance,
    select: (owner, active) => (owner.scope.kind === 'root' && active ? (true as const) : undefined),
  });
  slots.register(
    'conversation.input.attachments',
    function ControlledAttachments({
      scope,
      attachments,
      limits,
      loading,
      error,
      canAcceptDrop,
      addFiles,
      removeAttachment,
    }) {
      if (scope.kind !== 'root') return null;
      return (
        <section aria-label="Controlled attachments" data-loading={loading} data-drop={canAcceptDrop}>
          <output>{attachments.length + '/' + limits.count}</output>
          <button type="button" onClick={() => void addFiles([new File(['Example'], 'caller.txt')])}>
            Add controlled file
          </button>
          <button
            type="button"
            onClick={() => void addFiles([new File([new Uint8Array(limits.fileBytes + 1)], 'large.txt')])}
          >
            Reject oversized file
          </button>
          {attachments.map((file) => (
            <button key={file.key} type="button" onClick={() => removeAttachment(file.key)}>
              Remove {file.name}
            </button>
          ))}
          {error !== undefined && <span role="status">{String(error)}</span>}
        </section>
      );
    },
    { priority: 20 },
  );
  slots.register(
    'conversation.chat.turnTail',
    ({ turn }) => <span data-turn-tail={turn.id}>Tail {turn.messages.length}</span>,
    { id: 'fixture' },
  );
  slots.register(
    'conversation.chat.assistant-actions',
    () => (
      <button type="button" data-assistant-action="">
        Assistant action
      </button>
    ),
    { id: 'fixture' },
  );
  const Content = slots.factory('conversation.content');
  const Reasoning = slots.factory('conversation.chat.reasoning.content');
  const UserText = slots.factory('conversation.user.text');
  const control = store({
    workspaceId: 'A',
    mode: 'open' as 'open' | 'disabled' | 'blocked',
    source: 'Root reasoning',
  });
  slots.register(
    'root',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({ hooks: { control } }),
      'common',
    )(function Root({ useControl }) {
      const { workspaceId, mode, source } = useControl((value) => value);
      return (
        <main>
          <div className="fixture-conversations">
            {['one', 'two', 'empty'].map((sessionId) => (
              <section key={sessionId} aria-label={sessionId} className="fixture-conversation">
                <Content workspaceId="A" scope={{ kind: 'session', sessionId }} />
              </section>
            ))}
          </div>
          <section aria-label="root" className="fixture-conversation">
            <Content
              workspaceId={workspaceId}
              scope={{ kind: 'root' }}
              disabled={mode === 'disabled'}
              blocked={mode === 'blocked' ? { reason: 'Choose a model' } : undefined}
            />
          </section>
          <section aria-label="pure">
            <Reasoning source={source} running />
            <UserText source="@alice" workspaceId={undefined} scope={{ kind: 'session', sessionId: 'one' }} />
            <UserText
              source="fallback"
              workspaceId={undefined}
              scope={{ kind: 'session', sessionId: 'one' }}
              nodes={[{ id: 'orphan', start: 0, end: 8, data: { label: 'Do not display this payload' } }]}
            />
          </section>
        </main>
      );
    }),
    {},
  );
  let removeMenuProbe = () => {};
  window.conversationSemantics = {
    installMenuProbe() {
      removeMenuProbe = slots.register(
        'conversation.session.header.views.actions',
        slots.bind((_owner: Observable<SlotProps<'conversation.session.header.views.actions'>>, signal) => {
          stats.menuAcquired++;
          signal.addEventListener('abort', () => stats.menuReleased++, { once: true });
          return {};
        }, 'conversation')(({ entries, onDismiss }) => (
          <>
            <span data-menu-roster={entries.length} />
            <button role="menuitem" type="button" onClick={onDismiss}>
              Close probe menu
            </button>
          </>
        )),
        { id: 'views', priority: 20 },
      );
    },
    removeMenuProbe: () => removeMenuProbe(),
    guidance: (enabled) => guidance.set(enabled),
    turn(state) {
      const source = states.get('two')!;
      const current = source.getSnapshot();
      const run = {
        id: 'fixture-run',
        sessionId: 'two',
        state: 'completed' as const,
        inputEntryId: null,
        createdAt: '',
      };
      if (state === 'completed') {
        source.set({ ...current, data: { ...current.data!, partial: '', run } });
        return;
      }
      const timeline: SessionSnapshot['timeline'] =
        state === 'record-only'
          ? [
              {
                type: 'record',
                id: 'only-record',
                plugin: 'fixture',
                instanceId: 'fixture',
                kind: 'result',
                title: 'Record-only result',
                runId: run.id,
              },
            ]
          : [
              user('turn-input', 'Turn input'),
              {
                type: 'message',
                role: 'assistant',
                id: 'intermediate',
                parentId: 'turn-input',
                timestamp: 3,
                runId: run.id,
                content: [{ type: 'text', text: 'Intermediate assistant' }],
              },
            ];
      source.set({
        ...current,
        data: {
          ...current.data!,
          timeline,
          leafId: timeline.at(-1)!.id,
          partial: state === 'running' ? 'Continuing response' : '',
          run: { ...run, state: state === 'running' ? 'running' : 'completed' },
        },
      });
    },
    pendingInput() {
      const source = states.get('two')!;
      const current = source.getSnapshot();
      source.set({
        ...current,
        data: {
          ...current.data!,
          timeline: [
            ...current.data!.timeline,
            {
              type: 'input',
              id: 'pending-input',
              timestamp: 2,
              state: 'pending',
              text: 'Pending input',
              attachments: [],
              origin: { source: 'user' },
            },
          ],
        },
      });
    },
    workspace: (workspaceId) => control.set({ ...control.getSnapshot(), workspaceId }),
    mode: (mode) => control.set({ ...control.getSnapshot(), mode }),
    reasoning: (source) => control.set({ ...control.getSnapshot(), source }),
    removeMention,
    removeInteraction,
    removeActivity,
    removeBeta,
    stats: () => structuredClone(stats),
    dispose: () => ctx.fiber.dispose(),
  };
  ctx.emit('loader/settled');
}
void start();
