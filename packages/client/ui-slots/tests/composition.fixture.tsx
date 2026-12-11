import { Suspense, useState } from 'react';
import { Context } from 'mini-harness/cordis';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import type { FactoryViewProps, SlotViewProps } from '../src/browser/api.ts';
import { Slot } from '../src/browser/slot.tsx';
import slotsPlugin from '../src/browser/setup.tsx';

declare module '../src/browser/api.ts' {
  interface SlotMap {
    'fixture.chain': { kind: 'chain'; scope: 'session' };
    'fixture.hoc': { kind: 'hoc'; scope: 'root' };
    'fixture.card.after': { kind: 'list'; scope: 'session' };
    'fixture.card.local': { kind: 'single'; scope: 'session-maybe' };
    'fixture.inline': {
      kind: 'keyed';
      scope: 'root';
      keyProps: { text: { text: string }; count: { count: number } };
    };
  }
  interface SlotFactoryMap {
    'fixture.card': {
      scope: 'session';
      props: { label: string };
      slots: {
        content: { scope: 'session'; props: { label: string } };
        footer: { scope: 'root' };
      };
    };
  }
}
interface Stats {
  acquisitions: number;
  liveBindings: number;
  liveSources: number;
  liveLocals: number;
  loads: string[];
  releases: string[];
  clicked: string;
}
interface Fixture {
  commit(): void;
  resource(value: string): void;
  request(session: string, value?: string): void;
  exactWrapper(): void;
  host(active: boolean): void;
  stats(): Stats;
  dispose(): Promise<void>;
}
declare global {
  interface Window {
    slotFixture: Fixture;
  }
}

export async function start() {
  const ctx = new Context();
  await ctx.plugin(slotsPlugin);
  const slots = ctx.miniSlots;
  const revision = { revision: 0 };
  slots.installLocale({
    getSnapshot: () => revision,
    subscribe: () => () => {},
    bind: () => (key) => key,
    resolveText: (value) => (typeof value === 'string' ? value : value.en),
    formatError: String,
  });
  const stats: Stats = {
    acquisitions: 0,
    liveBindings: 0,
    liveSources: 0,
    liveLocals: 0,
    loads: [],
    releases: [],
    clicked: '',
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
  const state = store({ committed: false, resource: 'A' });
  const requests = store<ReadonlyMap<string, string>>(new Map());
  const resources = createResourceProvider(
    {
      key: (owner: { resource: string }) => owner.resource,
      async load(owner, signal) {
        stats.loads.push(owner.resource);
        signal.addEventListener('abort', () => stats.releases.push(owner.resource), { once: true });
        return owner.resource;
      },
    },
    ctx.fiber,
  );
  type ResourceProps = SlotViewProps & { resource: string };
  const ResourceView = slots.bind(
    (owner: Observable<ResourceProps>, signal) => {
      stats.acquisitions++;
      stats.liveBindings++;
      signal.addEventListener('abort', () => stats.liveBindings--, { once: true });
      return {
        hooks: { resource: resources.follow(owner, signal) },
        click() {
          stats.clicked = owner.getSnapshot().resource;
        },
      };
    },
    function Resource({ resource, useResource, click }) {
      const snapshot = useResource((value) => value.data);
      const [count, setCount] = useState(0);
      return (
        <button
          data-testid="resource"
          onClick={() => {
            setCount(count + 1);
            click();
          }}
        >
          {resource}:{snapshot}:{count}
        </button>
      );
    },
    'common',
  );
  const never = new Promise<never>(() => {});
  function Suspended(): never {
    throw never;
  }
  function Local({ label, scope }: SlotViewProps<'session'> & { label: string }) {
    const [count, setCount] = useState(0);
    return (
      <button data-testid={label} onClick={() => setCount(count + 1)}>
        {label}:{scope.sessionId}:{count}
      </button>
    );
  }
  const Alternate = slots.bind(
    (_owner: Observable<SlotViewProps<'session'> & { label: string }>, signal) => {
      stats.liveLocals++;
      signal.addEventListener('abort', () => stats.liveLocals--, { once: true });
      return {};
    },
    function Alternate({ label, scope }) {
      const [failed, setFailed] = useState(false);
      if (failed) throw new Error('Fixture local failed');
      return (
        <>
          <output>
            {label}:{scope.sessionId}:alternate
          </output>
          <button data-testid="fail-local" onClick={() => setFailed(true)}>
            Fail local
          </button>
        </>
      );
    },
    'common',
  );
  const Footer = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({ local: slots.outlet('fixture.card.local') }),
    function Footer({ local }) {
      return <Slot outlet={local} />;
    },
    'common',
  );
  const Card = slots.bind(
    (_owner: Observable<FactoryViewProps<'fixture.card'>>) => ({ after: slots.outlet('fixture.card.after') }),
    function Card({ label, components, after }) {
      return (
        <section>
          <components.content label={label} />
          <components.footer />
          <Slot outlet={after} only="foreign-card" />
        </section>
      );
    },
    'common',
  );
  slots.registerFactory('fixture.card', Card, {
    scope: 'session',
    slots: {
      content: { scope: 'session', component: Local },
      footer: { scope: 'root', component: Footer },
    },
    children: {
      'fixture.card.after': { kind: 'list', scope: 'session' },
      'fixture.card.local': { kind: 'single', scope: 'session-maybe' },
    },
  });
  slots.register('fixture.card.local', ({ scope }) => <small>local:{scope.kind}</small>, {});
  slots.register('fixture.card.after', ({ scope }) => <small>after:{scope.sessionId}</small>, {
    id: 'foreign-card',
  });
  slots.register('fixture.card.after', () => <p>Unselected detail</p>, { id: 'other-card' });
  const DefaultCard = slots.factory('fixture.card');
  const AlternateCard = slots.factory('fixture.card', { content: Alternate });
  slots.register('fixture.inline', ({ text }) => <span>{text}</span>, { key: 'text' });
  slots.register('fixture.inline', ({ count }) => <span>{count}</span>, { key: 'count' });
  slots.register(
    'fixture.chain',
    ({ matched, scope }: SlotViewProps<'session'> & { matched: string }) => (
      <button>
        Answer:{scope.sessionId}:{matched}
      </button>
    ),
    {
      id: 'requests',
      priority: 10,
      source(scope, signal) {
        if (scope.kind !== 'session') throw new Error('Expected an explicit session');
        stats.liveSources++;
        signal.addEventListener('abort', () => stats.liveSources--, { once: true });
        return {
          getSnapshot: () => requests.getSnapshot().get(scope.sessionId),
          subscribe: requests.subscribe,
        };
      },
      select(_owner, snapshot) {
        return snapshot;
      },
    },
  );
  slots.register(
    'fixture.chain',
    ({ matched, scope }: SlotViewProps<'session'> & { matched: string }) => (
      <button>
        Urgent:{scope.sessionId}:{matched}
      </button>
    ),
    {
      id: 'requests',
      priority: 20,
      source: requests,
      select(owner, snapshot) {
        const request = snapshot.get(owner.scope.sessionId);
        if (request?.startsWith('urgent')) return request;
      },
    },
  );
  slots.register('fixture.hoc', ({ children }) => <div data-layer="wildcard">{children}</div>, {
    id: 'theme',
    order: 1,
  });
  slots.register('fixture.hoc', ({ children }) => <div data-layer="inner">{children}</div>, {
    id: 'inner',
    order: 2,
  });
  const removeExact = slots.register(
    'fixture.hoc',
    ({ children }) => <div data-layer="exact">{children}</div>,
    { id: 'theme', key: 'code', order: 1 },
  );
  const Root = slots.bind(
    (_owner: Observable<SlotViewProps>) => ({
      hooks: { state },
      chain: slots.outlet('fixture.chain'),
      hoc: slots.outlet('fixture.hoc'),
      inline: slots.outlet('fixture.inline'),
    }),
    function Root({ signal, scope, useState: useFixtureState, chain, hoc, inline }) {
      if (false) {
        // @ts-expect-error The key selects the owner contract; other keys cannot widen it.
        <Slot outlet={inline} entryKey="text" owner={{ count: 1 }} />;
      }
      const current = useFixtureState((value) => value);
      return (
        <main>
          <p data-testid="inline">
            <Slot outlet={inline} entryKey="text" owner={{ text: 'inline:' }} />
            <Slot outlet={inline} entryKey="count" owner={{ count: 2 }} />
          </p>
          {current.committed ? (
            <ResourceView signal={signal} scope={scope} resource={current.resource} />
          ) : (
            <Suspense fallback={<p>Suspended</p>}>
              <ResourceView signal={signal} scope={scope} resource={current.resource} />
              <Suspended />
            </Suspense>
          )}
          <Slot outlet={chain} scope={{ kind: 'session', sessionId: 'one' }} fallback={<p>Composer:one</p>} />
          <Slot outlet={chain} scope={{ kind: 'session', sessionId: 'two' }} fallback={<p>Composer:two</p>} />
          <Slot outlet={hoc} entryKey="code">
            <span data-testid="wrapped">body</span>
          </Slot>
          <DefaultCard label="first" scope={{ kind: 'session', sessionId: 'one' }} />
          <DefaultCard label="second" scope={{ kind: 'session', sessionId: 'one' }} />
          <AlternateCard label="third" scope={{ kind: 'session', sessionId: 'two' }} />
        </main>
      );
    },
    'common',
  );
  function registerHost() {
    return slots.register('root', Root, {
      children: {
        'fixture.chain': { kind: 'chain', scope: 'session' },
        'fixture.hoc': { kind: 'hoc', scope: 'root' },
        'fixture.inline': { kind: 'keyed', scope: 'root', keys: ['text', 'count'] },
      },
    });
  }
  let host: (() => void) | undefined = registerHost();
  window.slotFixture = {
    commit() {
      state.set({ ...state.getSnapshot(), committed: true });
    },
    resource(resource) {
      state.set({ ...state.getSnapshot(), resource });
    },
    request(session, value) {
      const next = new Map(requests.getSnapshot());
      if (value === undefined) next.delete(session);
      else next.set(session, value);
      requests.set(next);
    },
    exactWrapper: removeExact,
    host(active) {
      if (active && !host) host = registerHost();
      else if (!active && host) {
        host();
        host = undefined;
      }
    },
    stats: () => ({ ...stats }),
    dispose: () => ctx.fiber.dispose(),
  };
  ctx.emit('loader/settled');
}
void start();
