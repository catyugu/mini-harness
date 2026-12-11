import { StrictMode, Suspense, useLayoutEffect, useState } from 'react';
import { Context } from 'mini-harness/cordis';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { createResourceProvider, type ResourceSnapshot } from '@mini-harness/ui-runtime/resource';
import type { FactoryViewProps, PropsLocale, SlotViewProps, SnapshotSelector } from '../src/browser/api.ts';
import { Slot, ViewBoundary } from '../src/browser/slot.tsx';
import slotsPlugin from '../src/browser/setup.tsx';

declare module '../src/browser/api.ts' {
  interface SlotMap {
    'fixture.chain': { kind: 'chain'; scope: 'session' };
    'fixture.hoc': { kind: 'hoc'; scope: 'root' };
    'fixture.empty': { kind: 'hoc'; scope: 'root' };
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
  sourceAcquisitions: number;
  sourceReleases: number;
  liveLocals: number;
  liveDefaultLocals: number;
  defaultAcquisitions: number;
  defaultReleases: number;
  liveChildren: number;
  childAcquisitions: string[];
  loads: string[];
  releases: string[];
  clicked: string;
}
interface Fixture {
  commit(): void;
  resource(value: string): void;
  request(session: string, value?: string): void;
  unrelated(active: boolean): void;
  capture(): void;
  first(active: boolean): void;
  factory(active: boolean): void;
  cancellable(): void;
  cancelOccurrence(): void;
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
    sourceAcquisitions: 0,
    sourceReleases: 0,
    liveLocals: 0,
    liveDefaultLocals: 0,
    defaultAcquisitions: 0,
    defaultReleases: 0,
    liveChildren: 0,
    childAcquisitions: [],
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
  const state = store({ committed: false, resource: 'A', first: true, captured: 0, cancellable: false });
  const occurrence = new AbortController();
  const requests = store<ReadonlyMap<string, string>>(new Map());
  if (false) {
    slots.bind(
      (_owner: Observable<{ text: string }>) => ({}),
      'common',
    )(
      // @ts-expect-error Locale owns text; a business owner cannot silently replace it.
      (_props: { text: string }) => null,
    );
    slots.bind(
      (_owner: Observable<{ open(): void }>) => ({ open() {} }),
      'common',
    )(
      // @ts-expect-error Owner and injection cannot both own the same callback.
      () => null,
    );
    slots.bind(
      () => ({ text: 'replacement' }),
      'common',
    )(
      // @ts-expect-error Injection cannot replace locale properties.
      () => null,
    );
    slots.bind(
      () => ({ signal: ctx.fiber.signal }),
      'common',
    )(
      // @ts-expect-error Injection cannot replace the framework's signal.
      () => null,
    );
    slots.bind(
      () => ({ scope: { kind: 'root' as const } }),
      'common',
    )(
      // @ts-expect-error Injection cannot replace the framework's scope.
      () => null,
    );
    slots.bind(
      () => ({ hooks: { state }, useState() {} }),
      'common',
    )(
      // @ts-expect-error Generated source hooks cannot replace injected commands.
      () => null,
    );
  }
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
  type ResourceProps = SlotViewProps<'root'> & { resource: string };
  function Resource({
    resource,
    useResource,
    click,
  }: ResourceProps &
    PropsLocale<'common'> & {
      useResource: SnapshotSelector<ResourceSnapshot<string | undefined>>;
      click(): void;
    }) {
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
  }
  const ResourceView = slots.bind((owner: Observable<ResourceProps>, signal) => {
    stats.acquisitions++;
    stats.liveBindings++;
    signal.addEventListener('abort', () => stats.liveBindings--, { once: true });
    return {
      hooks: { resource: resources.follow(owner, signal) },
      click() {
        stats.clicked = owner.getSnapshot().resource;
      },
    };
  }, 'common')(Resource);
  const never = new Promise<never>(() => {});
  function Suspended(): never {
    throw never;
  }
  const Local = slots.bind((_owner: Observable<SlotViewProps<'session'> & { label: string }>, signal) => {
    stats.liveDefaultLocals++;
    stats.defaultAcquisitions++;
    signal.addEventListener(
      'abort',
      () => {
        stats.liveDefaultLocals--;
        stats.defaultReleases++;
      },
      { once: true },
    );
    return {};
  }, 'common')(function Local({ label, scope }) {
    const [count, setCount] = useState(0);
    return (
      <button data-testid={label} onClick={() => setCount(count + 1)}>
        {label}:{scope.sessionId}:{count}
      </button>
    );
  });
  const OnlyChild = slots.bind((owner: Observable<SlotViewProps & { label: string }>, signal) => {
    stats.childAcquisitions.push(owner.getSnapshot().label);
    stats.liveChildren++;
    signal.addEventListener('abort', () => stats.liveChildren--, { once: true });
    return {};
  }, 'common')(function OnlyChild({ label }) {
    const [count, setCount] = useState(0);
    return (
      <button data-testid={label} onClick={() => setCount(count + 1)}>
        {label}:{count}
      </button>
    );
  });
  const Alternate = slots.bind((_owner: Observable<SlotViewProps<'session'> & { label: string }>, signal) => {
    stats.liveLocals++;
    signal.addEventListener('abort', () => stats.liveLocals--, { once: true });
    return {};
  }, 'common')(function Alternate({ label, scope }) {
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
  });
  const Footer = function Footer() {
    return <Slot name="fixture.card.local" />;
  };
  if (false) {
    slots.registerFactory(
      'fixture.card',
      slots.bind(
        (_owner: Observable<FactoryViewProps<'fixture.card'>>) => ({
          labelFor: (label: string) => label,
        }),
        'common',
      )(({ components, label, scope, labelFor }) => (
        <components.content label={labelFor(label) + scope.sessionId} />
      )),
      {
        scope: 'session',
        slots: {
          content: { scope: 'session', component: Local },
          footer: { scope: 'root', component: Footer },
        },
      },
    );
  }
  let retained: FactoryViewProps<'fixture.card'>['components']['content'] | undefined;
  const Card = slots.bind(
    (_owner: Observable<FactoryViewProps<'fixture.card'>>) => ({
      hooks: { state },
    }),
    'common',
  )(function Card({ label, components, useState: useFixtureState }) {
    useLayoutEffect(() => {
      if (label === 'first') retained = components.content;
    }, [label, components]);
    const captured = useFixtureState((value) => value.captured);
    const Captured = retained;
    return (
      <section>
        <components.content label={label} />
        <components.footer />
        <Slot name="fixture.card.after" only="foreign-card" />
        {label === 'second' && captured > 0 && Captured && (
          <ViewBoundary key={captured} fallback={<p>Cross occurrence rejected</p>}>
            <Captured label="escaped-sibling" scope={{ kind: 'session', sessionId: 'other' }} />
          </ViewBoundary>
        )}
      </section>
    );
  });
  const defineCard = () =>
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
  let factory: (() => void) | undefined = defineCard();
  slots.register('fixture.card.local', ({ scope }) => <small>local:{scope.kind}</small>, {});
  slots.register('fixture.card.after', ({ scope }) => <small>after:{scope.sessionId}</small>, {
    id: 'foreign-card',
  });
  slots.register('fixture.card.after', () => <p>Unselected detail</p>, { id: 'other-card' });
  const DefaultCard = slots.factory('fixture.card');
  const AlternateCard = slots.factory('fixture.card', { content: Alternate });
  slots.register('fixture.inline', ({ text }) => <span>{text}</span>, { key: 'text' });
  slots.register(
    'fixture.inline',
    slots.bind(
      (owner: Observable<SlotViewProps<'root'> & { count: number }>) => ({
        readCount: () => owner.getSnapshot().count,
      }),
      'common',
    )(({ readCount }) => <span>{readCount()}</span>),
    { key: 'count' },
  );
  slots.register(
    'fixture.chain',
    function Answer({ matched, scope }: SlotViewProps<'session'> & { matched: string }) {
      const [count, setCount] = useState(0);
      return (
        <button
          data-testid={'answer-' + scope.sessionId}
          data-count={count}
          onClick={() => setCount(count + 1)}
        >
          Answer:{scope.sessionId}:{matched}
        </button>
      );
    },
    {
      id: 'requests',
      priority: 10,
      source(scope, signal) {
        if (scope.kind !== 'session') throw new Error('Expected an explicit session');
        stats.liveSources++;
        stats.sourceAcquisitions++;
        signal.addEventListener(
          'abort',
          () => {
            stats.liveSources--;
            stats.sourceReleases++;
          },
          { once: true },
        );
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
  slots.register(
    'fixture.hoc',
    function Duplicate({ children }) {
      const [failed, setFailed] = useState(false);
      if (failed) throw new Error('Fixture wrapper failed');
      return (
        <div>
          <button data-testid="fail-wrapper" onClick={() => setFailed(true)}>
            Fail wrapper
          </button>
          {children}
          {children}
        </div>
      );
    },
    { id: 'duplicate', key: 'twice', order: 0 },
  );
  const Root = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { state },
    }),
    'common',
  )(function Root({ signal, scope, useState: useFixtureState }) {
    if (false) {
      // @ts-expect-error The key selects the owner contract; other keys cannot widen it.
      <Slot name="fixture.inline" entryKey="text" owner={{ count: 1 }} />;
      // @ts-expect-error A session position cannot receive a root scope.
      <Slot name="fixture.chain" scope={{ kind: 'root' }} />;
      // @ts-expect-error Names come from the public contract.
      <Slot name="fixture.unknown" />;
      // @ts-expect-error Metadata observation is not a render transport.
      <Slot outlet={slots.outlet('fixture.chain')} />;
    }
    const current = useFixtureState((value) => value);
    const Captured = retained;
    return (
      <main>
        <ViewBoundary fallback={<p>Undeclared child rejected</p>}>
          <Slot name="fixture.card.after" scope={{ kind: 'session', sessionId: 'one' }} />
        </ViewBoundary>
        <p data-testid="inline">
          <Slot name="fixture.inline" entryKey="text" owner={{ text: 'inline:' }} />
          <Slot name="fixture.inline" entryKey="count" owner={{ count: 2 }} />
        </p>
        {current.committed ? (
          <ResourceView signal={signal} scope={scope} resource={current.resource} />
        ) : (
          <Suspense fallback={<p>Suspended</p>}>
            <ResourceView signal={signal} scope={scope} resource={current.resource} />
            <Suspended />
          </Suspense>
        )}
        <Slot
          name="fixture.chain"
          scope={{ kind: 'session', sessionId: 'one' }}
          fallback={<p>Composer:one</p>}
        />
        <Slot
          name="fixture.chain"
          scope={{ kind: 'session', sessionId: 'two' }}
          fallback={<p>Composer:two</p>}
        />
        <Slot name="fixture.hoc" entryKey="code">
          <span data-testid="wrapped">body</span>
        </Slot>
        <StrictMode>
          <Suspense fallback={<p>Wrapped suspended</p>}>
            <Slot name="fixture.hoc" entryKey="twice">
              <OnlyChild label="abandoned-child" signal={signal} scope={scope} />
            </Slot>
            <Suspended />
          </Suspense>
          <Slot name="fixture.hoc" entryKey="twice">
            <OnlyChild label="once-child" signal={signal} scope={scope} />
          </Slot>
        </StrictMode>
        {current.first && <DefaultCard label="first" scope={{ kind: 'session', sessionId: 'one' }} />}
        <DefaultCard label="second" scope={{ kind: 'session', sessionId: 'one' }} />
        <AlternateCard label="third" scope={{ kind: 'session', sessionId: 'two' }} />
        {current.cancellable && (
          <>
            <DefaultCard
              label="cancellable"
              scope={{ kind: 'session', sessionId: 'one' }}
              signal={occurrence.signal}
            />
            <Slot
              name="fixture.chain"
              scope={{ kind: 'session', sessionId: 'cancel' }}
              signal={occurrence.signal}
              fallback={<p data-testid="cancellable-fallback">Fallback</p>}
            />
            <Slot name="fixture.empty" signal={occurrence.signal}>
              <span data-testid="cancellable-child">Unwrapped child</span>
            </Slot>
          </>
        )}
        {current.captured > 0 && Captured && (
          <ViewBoundary key={current.captured} fallback={<p>Outside occurrence rejected</p>}>
            <Captured label="escaped-root" scope={{ kind: 'session', sessionId: 'other' }} />
          </ViewBoundary>
        )}
      </main>
    );
  });
  function registerHost() {
    return slots.register('root', Root, {
      children: {
        'fixture.chain': { kind: 'chain', scope: 'session' },
        'fixture.hoc': { kind: 'hoc', scope: 'root' },
        'fixture.empty': { kind: 'hoc', scope: 'root' },
        'fixture.inline': { kind: 'keyed', scope: 'root', keys: ['text', 'count'] },
      },
    });
  }
  let host: (() => void) | undefined = registerHost();
  let unrelated: (() => void) | undefined;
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
    unrelated(active) {
      if (active && !unrelated)
        unrelated = slots.register('fixture.chain', () => null, { id: 'unrelated', select: () => undefined });
      else if (!active && unrelated) {
        unrelated();
        unrelated = undefined;
      }
    },
    capture() {
      state.set({ ...state.getSnapshot(), captured: state.getSnapshot().captured + 1 });
    },
    first(first) {
      state.set({ ...state.getSnapshot(), first });
    },
    factory(active) {
      if (active && !factory) factory = defineCard();
      else if (!active && factory) {
        factory();
        factory = undefined;
      }
    },
    cancellable() {
      state.set({ ...state.getSnapshot(), cancellable: true });
    },
    cancelOccurrence() {
      occurrence.abort();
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
