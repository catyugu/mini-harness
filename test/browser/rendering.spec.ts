import { build, mergeConfig } from 'vite';
import { browserLibrary } from '@mini-harness/build';
import { expectPresent } from '../support/required.ts';
import { expect, type Page } from '@playwright/test';
import type { ReactNode } from 'react';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { checkpointFixture } from '../support/mock-provider.ts';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { writeClientFixture, installClientFixture, writePlugin } from '../support/plugin-fixture.ts';

async function serveRendererFixture(page: Page, origin: string) {
  const output = await build(
    mergeConfig(
      browserLibrary({ slot: './packages/client/ui-renderer/src/browser/slot.tsx' }, [
        'react',
        'react/jsx-runtime',
        'react-dom',
        'react-dom/client',
      ]),
      { configFile: false, build: { write: false, manifest: false } },
    ),
  );
  if (!('output' in output)) throw new Error('Expected renderer fixture output');
  const renderer = output.output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
  if (!renderer || renderer.type !== 'chunk') throw new Error('Missing renderer fixture');
  const route = origin + '/renderer-fixture.js';
  await page.route(route, (request) =>
    request.fulfill({
      contentType: 'text/javascript',
      body: renderer.code,
    }),
  );
  return route;
}

interface BindingProbe {
  record: { injected: number; aborted: number };
  footer: { injected: number; aborted: number };
}

declare global {
  var __bindingProbe: BindingProbe | undefined;
}

test('renders and freezes Markdown blocks across streamed chunks', async ({ page, launch }) => {
  const { host } = await launch();
  await page.goto(host.url);
  const result = await page.evaluate(async (moduleUrl) => {
    const { MarkdownText } = await import(moduleUrl);
    const { createElement } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const target = document.createElement('div');
    document.body.append(target);
    const root = createRoot(target);
    const english = {
      code: 'Code',
      copy: 'Copy',
      copied: 'Copied',
      copyUnavailable: 'Copy unavailable',
      table: 'Markdown table',
    };
    const chinese = {
      code: '代码',
      copy: '复制',
      copied: '已复制',
      copyUnavailable: '无法复制',
      table: 'Markdown 表格',
    };
    const paint = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    let source = '';
    const append = async (chunk: string) => {
      source += chunk;
      root.render(createElement(MarkdownText, { text: source, streaming: true, labels: english }));
      await paint();
    };
    const rawHtml = '<p class="overlay">Literal &amp; text</p><img src="missing">';
    await append('# Heading\r');
    const heading = target.querySelector('h1');
    await append(
      '\n\r\nA<br> **bold** [reference][later].\r\n\r\n' + rawHtml + '\r\n\r\n```js\r\nconst value = 1;\r',
    );
    const openFence = target.querySelector('pre code')?.textContent?.trimEnd();
    await append('\n```\r\n\r\n| Column |\r\n| --- |\r\n| Item |\r\n\r\n- [x] Ready\r\n\r\n');
    const code = target.querySelector('pre code');
    await append('[later]: https://example.test\r\n\r\n[Unsafe](javascript:void(0))');
    const preview = {
      heading: target.querySelector('h1')?.textContent,
      retainedHeading: heading === target.querySelector('h1'),
      retainedCode: code === target.querySelector('pre code'),
      literalInline: target.querySelector('p')?.textContent,
      literalBlock: target.textContent?.includes(rawHtml),
      strong: target.querySelector('strong')?.textContent,
      openFence,
      copy: target.querySelector('button')?.textContent,
      table: target.querySelector('table td')?.textContent,
      task: target.querySelector('input:checked:disabled') !== null,
      sanitized: target.querySelector('img, .overlay, a[href]') === null,
    };
    root.render(createElement(MarkdownText, { text: source, labels: english }));
    await paint();
    const finalizedStream = {
      retainedHeading: heading === target.querySelector('h1'),
      retainedCode: code === target.querySelector('pre code'),
      reference: target.querySelector('a')?.getAttribute('href'),
    };
    source = '';
    await append('A new stream');
    const afterReset = target.textContent?.trim();
    root.render(createElement(MarkdownText, { text: 'A<br>B\n\n' + rawHtml, labels: english }));
    await paint();
    const finalized = {
      literal: target.textContent?.includes('A<br>B'),
      sanitized: target.querySelector('img, .overlay') === null,
    };
    root.render(
      createElement(MarkdownText, { text: '```\ncode\n```\n\n| A |\n|---|\n| B |', labels: chinese }),
    );
    await paint();
    const localized = {
      copy: target.querySelector('button')?.textContent,
      table: target.querySelector('[role=region]')?.getAttribute('aria-label'),
    };
    root.unmount();
    const disposed = target.childElementCount === 0;
    target.remove();
    return { preview, finalizedStream, afterReset, localized, finalized, disposed };
  }, '@catyugu/mini-harness/ui-primitives');
  expect(result).toEqual({
    preview: {
      heading: 'Heading',
      retainedHeading: true,
      retainedCode: true,
      literalInline: 'A<br> bold [reference][later].',
      literalBlock: true,
      strong: 'bold',
      openFence: 'const value = 1;',
      copy: 'Copy',
      table: 'Item',
      task: true,
      sanitized: true,
    },
    finalizedStream: { retainedHeading: true, retainedCode: true, reference: 'https://example.test' },
    afterReset: 'A new stream',
    localized: { copy: '复制', table: 'Markdown 表格' },
    finalized: { literal: true, sanitized: true },
    disposed: true,
  });
});

test('composes registered views, subscribes committed sources and isolates occurrence lifetimes', async ({
  page,
  launch,
}) => {
  const { host } = await launch();
  await page.goto(host.url);
  const result = await page.evaluate(
    async ({ resources, slots, registry }) => {
      const { createElement, StrictMode, Suspense, useState } = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { createResourceProvider } = await import(resources);
      const { FactorySlot, Slot } = await import(slots);
      const { SlotCore } = await import(registry);
      const lifetime = new AbortController();
      const errors: unknown[] = [];
      const core = new SlotCore(lifetime.signal, (error: unknown) => {
        errors.push(error);
      });
      core.declare('app.root', 'single', 'root');
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      const settle = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const notifications = new Set<() => void>();
      let snapshot = { selected: { text: 'Initial' }, unrelated: 0 };
      const source = {
        getSnapshot: () => snapshot,
        subscribe(notify: () => void) {
          notifications.add(notify);
          return () => {
            notifications.delete(notify);
          };
        },
      };
      const acquired: AbortSignal[] = [];
      const leases = new Map<string, number>();
      let renders = 0;
      let paired = true;
      let viewSignal: AbortSignal | undefined;
      const provider = createResourceProvider(
        {
          key: (resource: string) => resource,
          load: async (resource: string, signal: AbortSignal) => {
            acquired.push(signal);
            leases.set(resource, (leases.get(resource) ?? 0) + 1);
            signal.addEventListener('abort', () => leases.set(resource, leases.get(resource)! - 1), {
              once: true,
            });
            return resource;
          },
        },
        {
          signal: lifetime.signal,
          run: (task: (signal: AbortSignal) => Promise<string>, signal: AbortSignal) => task(signal),
        },
      );
      const releaseBound = core.register(
        'app.root',
        ({
          signal,
          resource,
          useStatus,
          useResource,
        }: {
          signal: AbortSignal;
          resource: string;
          useStatus<S>(select: (value: typeof snapshot) => S): S;
          useResource<S>(key: string, select: (value: { data?: string }) => S): S;
        }) => {
          renders++;
          viewSignal = signal;
          const result = useResource(resource, (value) => value.data);
          paired &&= result === undefined || result === resource;
          const [local, setLocal] = useState(0);
          return createElement(
            'span',
            { 'data-local': local, onClick: () => setLocal(local + 1) },
            useStatus((value) => value.selected).text,
          );
        },
        { inject: () => ({ hooks: { status: source }, keyedHooks: { resource: provider.source } }) },
      );
      const boundRoot = (resource: string) =>
        createElement(Slot, { core, outlet: core.outlet('app.root'), owner: { resource } });
      function Pending(): never {
        throw new Promise(() => {});
      }
      root.render(createElement(Suspense, { fallback: null }, boundRoot('A'), createElement(Pending)));
      await settle();
      const abandonedAcquisitions = acquired.length;
      root.render(createElement(StrictMode, null, boundRoot('A')));
      await settle();
      const committedRenders = renders;
      snapshot = { ...snapshot, unrelated: 1 };
      for (const notify of notifications) notify();
      await settle();
      const unrelatedRenders = renders - committedRenders;
      snapshot = { ...snapshot, selected: { text: 'Changed' } };
      for (const notify of notifications) notify();
      await settle();
      const selectedText = container.textContent;
      container.querySelector('span')!.click();
      await settle();
      const beforeReplacement = viewSignal;
      root.render(createElement(StrictMode, null, boundRoot('B')));
      await settle();
      const replacement = {
        leases: Object.fromEntries(leases),
        local: container.querySelector('span')!.dataset.local,
        stableView: viewSignal === beforeReplacement,
        paired,
      };

      releaseBound();
      let descendant: AbortSignal | undefined;
      let renderChild: ((name: string, owner: object) => unknown) | undefined;
      const releaseParent = core.register(
        'app.root',
        ({ renderSlot }: { renderSlot: (name: string, owner: object) => unknown }) => {
          renderChild = renderSlot;
          return renderSlot('dialog.root', {});
        },
        { children: { 'dialog.root': { kind: 'list', scope: 'root' } } },
      );
      core.register(
        'dialog.root',
        ({ signal }: { signal: AbortSignal }) => {
          descendant = signal;
          return null;
        },
        { id: 'child' },
      );
      root.render(
        createElement(StrictMode, null, createElement(Slot, { core, outlet: core.outlet('app.root') })),
      );
      await settle();
      let undeclaredRejected = false;
      try {
        renderChild!('main', {});
      } catch (error) {
        undeclaredRejected = error instanceof Error && error.message === 'Undeclared child slot: main';
      }
      releaseParent();
      const childRevoked = descendant?.aborted;
      let staleRejected = false;
      try {
        renderChild!('dialog.root', {});
      } catch (error) {
        staleRejected = error instanceof Error && error.message.includes('disposed Slot registration');
      }
      const keyed = {
        name: 'conversation.record',
        kind: 'keyed',
        scope: 'root',
        getSnapshot: () => [
          {
            id: 3,
            key: 'wildcard',
            scope: 'root',
            children: {},
            signal: lifetime.signal,
            View: () => 'Wildcard',
          },
          { id: 4, key: 'exact', scope: 'root', children: {}, signal: lifetime.signal, View: () => 'Exact' },
        ],
        subscribe: () => () => {},
      };
      // Snapshot identity is part of the observable contract.
      const keyedViews = keyed.getSnapshot();
      const outlet = { ...keyed, getSnapshot: () => keyedViews };
      const selections = [];
      for (const entryKey of [['exact', 'wildcard'], ['missing', 'wildcard'], ['missing']]) {
        root.render(createElement(Slot, { outlet, core, entryKey, fallback: 'Default' }));
        await settle();
        selections.push(container.textContent);
      }
      core.declare('conversation.composer-view', 'chain', 'root');
      const elections: string[] = [];
      const releaseDecline = core.register(
        'conversation.composer-view',
        () => {
          elections.push('decliner mounted');
          return 'wrong';
        },
        { priority: -2, select: () => null },
      );
      const releaseThrow = core.register('conversation.composer-view', () => 'wrong', {
        priority: -1,
        select: () => {
          throw new Error('selector failure');
        },
      });
      const releaseWinner = core.register(
        'conversation.composer-view',
        ({ matched }: { matched: string }) => matched,
        { select: ({ running }: { running: boolean }) => (running ? 'Matched' : null) },
      );
      const releaseLater = core.register('conversation.composer-view', () => 'Later', {
        select: ({ running }: { running: boolean }) => (running ? true : null),
      });
      function chain(running: boolean) {
        return createElement(Slot, {
          core,
          outlet: core.outlet('conversation.composer-view'),
          owner: { running, hasInput: true },
          fallback: 'Chain fallback',
        });
      }
      root.render(chain(true));
      await settle();
      elections.push(container.textContent ?? '');
      releaseWinner();
      await settle();
      elections.push(container.textContent ?? '');
      root.render(chain(false));
      await settle();
      elections.push(container.textContent ?? '');
      releaseDecline();
      releaseThrow();
      releaseLater();

      core.declare('conversation.hero.frame', 'hoc', 'root');
      const layer =
        (name: string) =>
        ({ children }: { children: ReactNode }) =>
          createElement('section', { 'data-layer': name }, children);
      const releaseOuter = core.register('conversation.hero.frame', layer('outer'), {
        id: 'outer',
        order: -1,
      });
      const releaseWildcard = core.register('conversation.hero.frame', layer('wildcard'), { id: 'inner' });
      const releaseExact = core.register('conversation.hero.frame', layer('exact'), {
        id: 'inner',
        key: 'hero',
      });
      const releaseShadow = core.register('conversation.hero.frame', layer('shadow'), {
        id: 'inner',
        key: 'hero',
        priority: -1,
      });
      const hierarchy = () =>
        Array.from(container.querySelectorAll<HTMLElement>('[data-layer]'), (node) => node.dataset.layer);
      function frame(entryKey: string) {
        return createElement(Slot, {
          core,
          outlet: core.outlet('conversation.hero.frame'),
          owner: { hero: true },
          entryKey,
          children: 'Content',
        });
      }
      const layers = [];
      root.render(frame('hero'));
      await settle();
      layers.push(hierarchy());
      releaseShadow();
      await settle();
      layers.push(hierarchy());
      releaseExact();
      await settle();
      layers.push(hierarchy());
      releaseWildcard();
      releaseOuter();
      await settle();
      layers.push(hierarchy());
      const hocContent = container.textContent;

      const caller = { id: 999, children: {}, signal: lifetime.signal, registrant: 'test-supplier' };
      const factoryLifetime = new AbortController();
      const factorySignals = new Map<string, AbortSignal>();
      function DefaultLabel({ text }: { text: string }) {
        return createElement('span', null, text);
      }
      function LocalLabel({ text }: { text: string }) {
        const [count, setCount] = useState(0);
        return createElement('button', { onClick: () => setCount(count + 1) }, text + ':' + count);
      }
      const factoryViews = [
        {
          id: 5,
          key: 'picker',
          scope: 'root',
          slots: { label: { scope: 'root' } },
          children: {},
          signal: factoryLifetime.signal,
          View: ({
            signal,
            name,
            useFactorySlot,
          }: {
            signal: AbortSignal;
            name: string;
            useFactorySlot(name: string, fallback: typeof DefaultLabel): typeof DefaultLabel;
          }) => {
            factorySignals.set(name, signal);
            const Label = useFactorySlot('label', DefaultLabel);
            if (name === 'Recursive') return factory(name);
            if (name === 'Cycle')
              return createElement(FactorySlot, {
                outlet: secondFactoryOutlet,
                caller,
                core,
                owner: { name: 'Return' },
                fallback: 'Cycle rejected',
              });
            if (name === 'Return') return factory('Cycle');
            return createElement(Label, { text: name });
          },
        },
      ];
      let currentFactories = factoryViews;
      const factoryListeners = new Set<() => void>();
      const factoryOutlet = {
        name: 'test.factory',
        kind: 'factory',
        scope: 'root',
        getSnapshot: () => currentFactories,
        subscribe: (notify: () => void) => {
          factoryListeners.add(notify);
          return () => factoryListeners.delete(notify);
        },
      };
      const secondFactoryOutlet = { ...factoryOutlet, name: 'files.tree' };
      function factory(name: string, local = false) {
        return createElement(FactorySlot, {
          key: name,
          outlet: factoryOutlet,
          caller,
          core,
          owner: { name },
          slots: local ? { label: LocalLabel } : {},
          fallback: 'Unavailable',
        });
      }
      root.render(createElement('div', null, factory('A', true), factory('B')));
      await settle();
      container.querySelector('button')!.click();
      await settle();
      root.render(createElement('div', null, factory('A', true), factory('B')));
      await settle();
      const independentLabels = container.textContent;
      const firstSignal = factorySignals.get('A');
      const secondSignal = factorySignals.get('B');
      root.render(createElement('div', null, factory('B')));
      await settle();
      const independentLifetime = firstSignal?.aborted && !secondSignal?.aborted;
      root.render(factory('Recursive'));
      await settle();
      const recursiveFactory = container.textContent;
      root.render(factory('Cycle'));
      await settle();
      const cyclicFactory = container.textContent;
      root.render(factory('B'));
      await settle();
      const restoredSignal = factorySignals.get('B');
      factoryLifetime.abort();
      currentFactories = [];
      for (const notify of factoryListeners) notify();
      await settle();
      const revokedFactory = restoredSignal?.aborted && container.textContent === 'Unavailable';
      root.unmount();
      container.remove();
      return {
        independentLabels,
        independentLifetime,
        recursiveFactory,
        cyclicFactory,
        revokedFactory,
        abandonedAcquisitions,
        unrelatedRenders,
        selectedText,
        replacement,
        childRevoked,
        undeclaredRejected,
        staleRejected,
        selections,
        elections,
        layers,
        hocContent,
        subscriptions: notifications.size,
        released: acquired.length > 0 && acquired.every((signal) => signal.aborted),
      };
    },
    {
      resources: '@catyugu/mini-harness/ui-runtime',
      slots: await serveRendererFixture(page, host.url),
      registry: '@catyugu/mini-harness/ui-slots',
    },
  );
  expect(result).toEqual({
    independentLabels: 'A:1B',
    independentLifetime: true,
    recursiveFactory: 'Unavailable',
    cyclicFactory: 'Cycle rejected',
    revokedFactory: true,
    abandonedAcquisitions: 0,
    unrelatedRenders: 0,
    selectedText: 'Changed',
    replacement: { leases: { A: 0, B: 1 }, local: '1', stableView: true, paired: true },
    childRevoked: true,
    undeclaredRejected: true,
    staleRejected: true,
    selections: ['Exact', 'Wildcard', 'Default'],
    elections: ['Matched', 'Later', 'Chain fallback'],
    layers: [['outer', 'shadow'], ['outer', 'exact'], ['outer', 'wildcard'], []],
    hocContent: 'Content',
    subscriptions: 0,
    released: true,
  });
});

test('inherits explicit scopes and five shares without cross-session state or supplier injection', async ({
  page,
  launch,
}) => {
  const { host } = await launch();
  await page.goto(host.url);
  const result = await page.evaluate(
    async ({ slotUrl, registryUrl }) => {
      const { createElement: h, memo, useState } = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { Slot, ViewBoundary } = await import(slotUrl);
      const { SlotCore } = await import(registryUrl);
      const lifetime = new AbortController();
      const errors: string[] = [];
      const core = new SlotCore(lifetime.signal, (error: Error) => errors.push(error.message));
      const localeListeners = new Set<() => void>();
      let language = 'EN';
      let revision = { revision: 0 };
      const translate = () => language;
      const locale = {
        getSnapshot: () => revision,
        subscribe: (listener: () => void) => {
          localeListeners.add(listener);
          return () => localeListeners.delete(listener);
        },
        bind: () => translate,
        resolveText: String,
        formatError: String,
      };
      const subscriptions = { A: 0, B: 0 };
      const sources = Object.fromEntries(
        ['A', 'B'].map((id) => {
          const value = { value: 'source-' + id };
          return [
            id,
            {
              getSnapshot: () => value,
              subscribe: () => {
                subscriptions[id as 'A' | 'B']++;
                return () => {
                  subscriptions[id as 'A' | 'B']--;
                };
              },
            },
          ];
        }),
      );
      function model() {
        let state = { count: 0 };
        const listeners = new Set<() => void>();
        return {
          getSnapshot: () => state,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          actions: {
            increment() {
              state = { count: state.count + 1 };
              for (const listener of listeners) listener();
            },
          },
        };
      }
      type Shares = {
        sessionId: string;
        caption: string;
        t(): string;
        signal: AbortSignal;
        business: string;
        callerOnly?: string;
        useStore<S>(select: (state: { count: number }) => S): S;
        actions: { increment(): void };
        alias: { increment(): void };
        renderSlot(name: string, owner: object): ReactNode;
        renderFactorySlot(name: string, owner: object): ReactNode;
      };
      const signals = new Map<string, AbortSignal>();
      const Label = memo(function Label(props: Shares) {
        const count = props.useStore((value) => value.count);
        signals.set(props.sessionId, props.signal);
        return h(
          'section',
          { 'data-local': props.sessionId },
          h('button', { onClick: props.actions.increment }, props.caption + ':' + props.t() + ':' + count),
          h(
            'output',
            { 'data-shares': props.sessionId },
            props.business + ':' + (props.actions === props.alias) + ':' + (props.callerOnly === undefined),
          ),
          props.renderSlot('fixture.child', { owner: 'local' }),
          props.renderFactorySlot('fixture.nested', {}),
        );
      });
      function Broken(): never {
        throw new Error('broken supplied local');
      }
      core.declare('fixture.factory', 'factory', 'session');
      core.register(
        'fixture.factory',
        ({
          useFactorySlot,
          name,
          fail,
        }: {
          useFactorySlot(
            name: string,
            fallback: typeof Label,
          ): import('react').ComponentType<{ caption: string }>;
          name: string;
          fail: boolean;
        }) => {
          const Local = useFactorySlot('label', Label);
          if (fail) throw new Error('broken occurrence');
          return h(Local, { caption: name });
        },
        {
          slots: { label: { scope: 'session' } },
          children: { 'fixture.child': { kind: 'single', scope: 'session' } },
          store: model,
          locale: 'common',
          inject: (sessionId: string, actions: Shares['actions']) => ({
            business: 'factory-' + sessionId,
            alias: actions,
          }),
        },
        'factory-plugin',
      );
      core.register(
        'fixture.child',
        ({
          owner,
          sessionId,
          useData,
        }: {
          owner: string;
          sessionId: string;
          useData<S>(select: (state: { value: string }) => S): S;
        }) => h('i', { 'data-source': sessionId }, owner + ':' + useData((value) => value.value)),
        {
          inject: (sessionId: string) => ({ hooks: { data: sources[sessionId] } }),
        },
        'child-plugin',
      );
      core.declare('fixture.nested', 'factory', 'session');
      core.register(
        'fixture.nested',
        ({ sessionId }: { sessionId: string }) => h('small', null, 'nested-' + sessionId),
        {},
        'nested-plugin',
      );
      core.declare('app.root', 'single', 'root');
      core.register(
        'app.root',
        ({
          SessionProvider,
          renderFactorySlot,
          left,
          broken,
          fail,
        }: {
          SessionProvider: import('react').ComponentType<{ session: string; children?: ReactNode }>;
          renderFactorySlot(name: string, owner: object, options?: object): ReactNode;
          left: boolean;
          broken: boolean;
          fail: boolean;
        }) =>
          h(
            'div',
            null,
            left &&
              h(
                SessionProvider,
                { key: 'A', session: 'A' },
                renderFactorySlot(
                  'fixture.factory',
                  { name: 'A', fail },
                  { slots: { label: broken ? Broken : Label }, fallback: 'Failed A' },
                ),
              ),
            h(
              SessionProvider,
              { key: 'B', session: 'B' },
              renderFactorySlot('fixture.factory', { name: 'B', fail: false }),
            ),
          ),
        { inject: () => ({ callerOnly: 'must-not-leak' }) },
        'supplier-plugin',
      );
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      const paint = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const render = (left = true, broken = false, fail = false) =>
        root.render(
          h(Slot, { core, locale, outlet: core.outlet('app.root'), owner: { left, broken, fail } }),
        );
      render();
      await paint();
      container.querySelector<HTMLButtonElement>('[data-local="A"] button')!.click();
      await paint();
      const independent = [...container.querySelectorAll('button')].map((node) => node.textContent);
      const shares = [...container.querySelectorAll('[data-shares]')].map((node) => node.textContent);
      const scoped = [...container.querySelectorAll('[data-source], small')].map((node) => node.textContent);
      language = 'ZH';
      revision = { revision: 1 };
      for (const listener of localeListeners) listener();
      await paint();
      const localized = [...container.querySelectorAll('button')].map((node) => node.textContent);
      render(true, true);
      await paint();
      const localFallback = container.querySelector('[data-local="A"] button')?.textContent;
      render(true, false, true);
      await paint();
      const isolated =
        container.textContent?.includes('Failed A') &&
        container.querySelector('[data-local="B"] button')?.textContent === 'B:ZH:0';
      const aSignal = signals.get('A');
      const bSignal = signals.get('B');
      render(false);
      await paint();
      const separateLifetime =
        aSignal?.aborted && !bSignal?.aborted && subscriptions.A === 0 && subscriptions.B === 1;
      render();
      await paint();
      const remounted = container.querySelector('[data-local="A"] button')?.textContent;
      const liveDefinition = core.outlet('fixture.factory').getSnapshot().length;

      core.declare('fixture.ordinary', 'single', 'root');
      core.register('fixture.ordinary', () => 'Survivor', { priority: 1 }, 'healthy-plugin');
      core.register(
        'fixture.ordinary',
        () => {
          throw new Error('bad ordinary head');
        },
        {},
        'bad-plugin',
      );
      root.render(h(Slot, { core, outlet: core.outlet('fixture.ordinary') }));
      await paint();
      const survivor = container.textContent;

      core.declare('fixture.hoc', 'hoc', 'root');
      core.register(
        'fixture.hoc',
        ({ children }: { children: ReactNode }) => h('section', { 'data-layer': 'healthy' }, children),
        { id: 'healthy' },
        'layer-plugin',
      );
      function Stateful() {
        const [count, setCount] = useState(0);
        return h('button', { onClick: () => setCount(count + 1) }, 'Content:' + count);
      }
      const frame = (children: ReactNode) =>
        h(Slot, { core, outlet: core.outlet('fixture.hoc'), entryKey: 'A', children });
      root.render(frame(h(Stateful)));
      await paint();
      const stableNode = container.querySelector('button')!;
      stableNode.click();
      await paint();
      core.register(
        'fixture.hoc',
        ({ children }: { children: ReactNode }) => children,
        { id: 'elsewhere', key: 'B' },
        'elsewhere-plugin',
      );
      await paint();
      const stableHoc =
        stableNode === container.querySelector('button') && stableNode.textContent === 'Content:1';
      const beforeContentFailure = errors.length;
      root.render(
        h(ViewBoundary, { origin: 'content-owner', fallback: 'Content failure' }, frame(h(Broken))),
      );
      await paint();
      const contentAttribution =
        container.textContent === 'Content failure' && errors.length === beforeContentFailure;
      root.unmount();
      lifetime.abort();
      container.remove();
      return {
        independent,
        shares,
        scoped,
        localized,
        localFallback,
        isolated,
        separateLifetime,
        remounted,
        liveDefinition,
        survivor,
        stableHoc,
        contentAttribution,
        subscriptions,
        localeSubscriptions: localeListeners.size,
        localAttribution: errors.some((value) => value.includes('fixture.factory:label (supplier-plugin)')),
        factoryAttribution: errors.some((value) => value.includes('fixture.factory (factory-plugin)')),
        ordinaryAttribution: errors.some((value) => value.includes('fixture.ordinary (bad-plugin)')),
      };
    },
    {
      slotUrl: await serveRendererFixture(page, host.url),
      registryUrl: '@catyugu/mini-harness/ui-slots',
    },
  );
  expect(result).toEqual({
    independent: ['A:EN:1', 'B:EN:0'],
    shares: ['factory-A:true:true', 'factory-B:true:true'],
    scoped: ['local:source-A', 'nested-A', 'local:source-B', 'nested-B'],
    localized: ['A:ZH:1', 'B:ZH:0'],
    localFallback: 'A:ZH:1',
    isolated: true,
    separateLifetime: true,
    remounted: 'A:ZH:0',
    liveDefinition: 1,
    survivor: 'Survivor',
    stableHoc: true,
    contentAttribution: true,
    subscriptions: { A: 0, B: 0 },
    localeSubscriptions: 0,
    localAttribution: true,
    factoryAttribution: true,
    ordinaryAttribution: true,
  });
});

test('keeps record and message-footer occurrences across History re-renders', async ({ page, launch }) => {
  let streamTool = () => {};
  let returnTool = () => {};
  let releaseModel = () => {};
  const modelReleased = new Promise<void>((resolve) => {
    releaseModel = () => resolve();
  });
  let modelSteps = 0;
  const { host } = await launch({
    reply: async ({ messages }) => {
      const last = messages.at(-1);
      if (last?.role === 'user') return { tool: 'ls', args: { path: '.' }, text: 'Checking the workspace.' };
      if (last?.role === 'tool' && modelSteps++ === 0)
        return { tool: 'await_probe', args: {}, text: 'Waiting for the probe.' };
      await modelReleased;
      return 'Probe complete';
    },
    prepare(paths, root) {
      const streamPath = join(root, 'probe-stream');
      const returnPath = join(root, 'probe-return');
      streamTool = () => writeFileSync(streamPath, '');
      returnTool = () => writeFileSync(returnPath, '');
      const folder = writePlugin(
        paths.plugins,
        'binding-probe',
        `
        import { existsSync } from 'node:fs';
        import { setTimeout } from 'node:timers/promises';
        export const inject = ['harnessSessions', 'harnessTools'];
        export const apply = (ctx) => {
          ctx.on('runs/tool-result', async (_content, { sessionId, tool }) => {
            if (tool !== 'ls') return;
            await ctx.harnessSessions.records(sessionId, {
              pluginId: 'binding-probe', instanceId: 'binding-probe',
            }).append({}, { kind: 'progress', title: 'Probe record' });
          });
          ctx.harnessTools.register({
            name: 'await_probe',
            access: 'always',
            description: 'Stream one line, then wait for the browser test to release this call.',
            parameters: { type: 'object', properties: {} },
            isConcurrencySafe: () => true,
            async execute(_args, { signal, write }) {
              while (!existsSync(${JSON.stringify(streamPath)})) await setTimeout(10, undefined, { signal });
              write('streamed probe output', 'output');
              while (!existsSync(${JSON.stringify(returnPath)})) await setTimeout(10, undefined, { signal });
              return { state: 'finished', content: [{ type: 'text', text: 'released' }] };
            },
          });
        };
        `,
      );
      writeClientFixture(
        folder,
        `
        import { useEffect, useState } from 'react';
        import { jsx } from 'react/jsx-runtime';
        export const inject = ['miniSlots', 'locale'];
        export function apply(ctx) {
          const stats = { record: { injected: 0, aborted: 0 }, footer: { injected: 0, aborted: 0 } };
          globalThis.__bindingProbe = stats;
          function probe(slot, kind, key) {
            function Probe({ signal }) {
              useEffect(() => {
                stats[kind].injected += 1;
                return () => { stats[kind].aborted += 1; };
              }, []);
              const [clicks, setClicks] = useState(0);
              return jsx('button', {
                className: 'probe-' + kind,
                onClick: () => { if (!signal.aborted) setClicks(clicks + 1); },
                children: kind + ':' + clicks,
              });
            }
            ctx.miniSlots.inject(slot, () => ctx.miniSlots.register(
              { name: slot, ...(kind === 'footer' ? { id: key } : { key }) }, Probe));
          }
          probe('conversation.message-footer', 'footer', 'binding-probe');
          probe('conversation.record', 'record', 'binding-probe:progress');
        }
        `,
      );
      installClientFixture(paths, 'binding-probe');
      addWebProfileEntries(paths, [{ insert: [{ id: 'binding-probe', name: 'binding-probe' }] }]);
    },
  });
  await openApp(page, host);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Probe binding');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const record = page.locator('.probe-record');
  const footers = page.locator('.probe-footer');
  await expect(record).toHaveText('record:0');
  await expect(footers).toHaveCount(2);
  await expect(footers.first()).toHaveText('footer:0');
  await record.click();
  await footers.first().click();
  await expect(record).toHaveText('record:1');
  await expect(footers.first()).toHaveText('footer:1');
  const probeTool = page.getByRole('button', { name: 'await probe', exact: true });
  await expect(probeTool).toHaveAttribute('aria-expanded', 'false');
  await probeTool.click();
  await expect(probeTool).toHaveAttribute('aria-expanded', 'true');
  const probeStats = () => page.evaluate(() => globalThis.__bindingProbe);
  const beforeTimelineUpdate = await probeStats();
  streamTool();
  await expect(page.getByText('streamed probe output', { exact: true })).toBeAttached();
  await expect(record).toHaveText('record:1');
  await expect(footers.first()).toHaveText('footer:1');
  expect(await probeStats()).toEqual(beforeTimelineUpdate);
  returnTool();
  releaseModel();
  await expect(page.getByText('Probe complete', { exact: true })).toBeVisible();
  const beforeRename = await probeStats();
  await page.getByRole('button', { name: 'Probe binding', exact: true }).hover();
  await page.getByRole('button', { name: 'Rename Probe binding' }).click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Renamed probe');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.locator('#viewTitle')).toHaveText('Renamed probe');
  await expect(record).toHaveText('record:1');
  await expect(footers.first()).toHaveText('footer:1');
  expect(await probeStats()).toEqual(beforeRename);
});

test('renders Markdown, tool output and checkpoint records in history', async ({ page, launch }) => {
  const longLine = 'x'.repeat(1200);
  let continueTools!: () => void;
  const toolsReady = new Promise<void>((resolve) => {
    continueTools = resolve;
  });
  const { host, mock } = await launch({
    reply: async ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.content.startsWith('Add latest notes')) return 'Added notes';
      if (last.content.startsWith('Write a continuation checkpoint')) return checkpointFixture;
      if (last.role === 'user')
        return {
          tool: 'ls',
          args: { path: '.' },
          text: 'Checking the workspace ([intermediate file](<docs/Sample File.txt>)).',
          ...(last.content.startsWith('Show a result') ? { thinking: 'Inspect the workspace first.' } : {}),
          callId: 'reused-tool',
        };
      if (last.content.includes('sample.txt')) {
        await toolsReady;
        return { tool: 'shell', args: { command: 'echo ' + longLine } };
      }
      return [
        '### Workspace',
        '[Sample file](<docs/Sample File.txt>) and [Same file](./docs/../docs/Sample%20File.txt).',
        '[External](https://example.test/).',
        '```text\n$code$ and \\(code\\)\n$$code$$\n\\[code\\]\n```',
        String.raw`Inline $x^2$ and \(\frac{1}{2}\).`,
        String.raw`Above display math
$$
\sum_{i=1}^n i
$$
Below display math`,
        String.raw`\[${'a+b+'.repeat(90)}c\]`,
        'Code: `$code$`, `\\(code\\)` and <code>$raw$</code>.',
        String.raw`Prices: $5.00 and $10.00. Escaped: \$x\$ and \\(not math\\). Use \[literal\] here.`,
        String.raw`Unfinished math: $x + 1 and \(y + 2.`,
        '$$unfinished display',
        String.raw`Broken math: $\frac{1}$.`,
        String.raw`Blocked math: \(\includegraphics{https://example.test/image.png}\).`,
        '- [x] Complete\n  - Plain nested item\n- [ ] Pending\n\n  A second paragraph\n- Plain item',
        '<img src=x onerror="alert(1)"><img class="file-type-icon" src=x>',
        '<p class="overlay">A tool note</p><input type="checkbox" checked>',
        '<ul><li><input type="text" value="Removed">Another item</li></ul>',
      ].join('\n\n');
    },
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, 'x'.repeat(160) + '.txt'), 'Wide listing');
      writeFileSync(join(cwd, 'sample.txt'), 'A second tool result');
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs', 'Sample File.txt'), 'Assistant link preview');
      const folder = writePlugin(
        paths.plugins,
        'bad-renderer',
        `
    export const inject = ["harnessSessions"];
    export const apply = (ctx) => {
          ctx.on("runs/tool-result", async (_content, { sessionId, tool }) => {
            if (tool === 'ls') await ctx.harnessSessions.records(sessionId, {
              pluginId: 'bad-renderer', instanceId: 'bad-renderer'
            }).append({}, { kind: 'progress', title: 'Tool progress record' });
          });
        };
    `,
      );
      writeClientFixture(
        folder,
        `
    import { useEffect, useState } from "react";
    import { ToolCard } from '@catyugu/mini-harness/ui-tool';
    export const inject = ["miniSlots", "locale"];

    function BrokenOutput() {
      const [failed, setFailed] = useState(false);
      useEffect(() => {
        const body = document.body;
        body.dataset.activeFailedRenderers = String(Number(body.dataset.activeFailedRenderers ?? 0) + 1);
        setFailed(true);
        return () => {
          body.dataset.activeFailedRenderers = String(Number(body.dataset.activeFailedRenderers) - 1);
        };
      }, []);
      if (failed) throw new Error('broken fixture tool renderer');
      return null;
    }

    export function apply(ctx) {
      ctx.miniSlots.inject('conversation.tool-view', function* () {
        yield ctx.miniSlots.register({ name: 'conversation.tool-view', key: 'ls', priority: 1, locale: 'common' }, ToolCard);
        yield ctx.miniSlots.register({ name: 'conversation.tool-view', key: 'ls' }, BrokenOutput);
      });
    }

    `,
      );
      installClientFixture(paths, 'bad-renderer');
      addWebProfileEntries(paths, [
        {
          insert: [
            {
              id: 'bad-renderer',
              name: 'bad-renderer',
            },
          ],
        },
      ]);
    },
  });
  const failures: string[] = [],
    unhandled: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('broken fixture tool renderer'))
      failures.push(message.text());
  });
  page.on('pageerror', (error) => {
    unhandled.push(error.message);
  });
  await openApp(page, host);
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill('Show a result ' + 'Workspace notes. '.repeat(300));
  await page.getByRole('button', { name: 'Send' }).click();
  const history = page.getByRole('region', { name: 'Messages' });
  const toolCard = (name: string) =>
    history.locator('[data-tool-call]').filter({ has: page.getByText(name, { exact: true }) });
  const listCard = toolCard('ls');
  const shellCard = toolCard('shell');
  const list = listCard.locator('[data-disclosure-row]').first();
  const shell = shellCard.locator('[data-disclosure-row]').first();
  const execution = history.locator('[data-execution]');
  const executionHeader = execution.locator('[data-disclosure-row]').first();
  const reasoning = page.locator('[data-reasoning]');
  const reasonHeader = reasoning.locator('[data-disclosure-row]');
  try {
    await expect(execution.locator('[data-execution-parts] > *')).toHaveText([
      /Reasoning/,
      'Checking the workspace (intermediate file).',
      'Tool progress record',
      /ls/,
    ]);
    const intermediateLink = execution.getByRole('link', { name: 'intermediate file' });
    await expect(executionHeader).toHaveText('Execution details');
    await expect(intermediateLink).toBeVisible();
    await intermediateLink.click();
    await expect(
      page.getByRole('complementary', { name: 'Workspace panel' }).getByText('Assistant link preview'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close workspace panel' }).click();
    await list.click();
  } finally {
    continueTools();
  }
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await expect(execution).toHaveAttribute('data-open', 'true');
  await executionHeader.click();
  await expect(list).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await executionHeader.click();
  await expect(listCard).toHaveAttribute('data-open', 'false');
  await expect(shell).toBeVisible();
  const markdown = page.locator('[data-message-role=assistant]').filter({
    has: page.getByRole('heading', { name: 'Workspace', exact: true }),
  });
  await expect(markdown.locator('p .katex math')).toHaveCount(3);
  await expect(markdown.locator('.katex-display math')).toHaveCount(2);
  await expect
    .poll(() =>
      markdown
        .locator('.katex .pstrut')
        .first()
        .evaluate((element) => parseFloat(getComputedStyle(element).height)),
    )
    .toBeGreaterThan(0);
  await expect(markdown.locator('.katex-error')).toHaveText(String.raw`\frac{1}`);
  await expect(markdown.locator('p', { hasText: 'Prices:' })).toHaveText(
    'Prices: $5.00 and $10.00. Escaped: $x$ and \\(not math\\). Use [literal] here.',
  );
  await expect(markdown.getByText('Unfinished math: $x + 1 and (y + 2.', { exact: true })).toBeVisible();
  await expect(markdown.getByText('$$unfinished display', { exact: true })).toBeVisible();
  await expect(markdown.locator('p > code')).toHaveText(['$code$', '\\(code\\)']);
  await expect(markdown).toContainText('<code>$raw$</code>');
  await expect(markdown.locator('[data-code-block] code')).toHaveText(
    '$code$ and \\(code\\)\n$$code$$\n\\[code\\]',
  );
  const wideMath = markdown.locator('[data-math=block]').last();
  await page.setViewportSize({ width: 390, height: 780 });
  await expect
    .poll(() =>
      wideMath.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          bounds.left >= 0 && bounds.right <= window.innerWidth && element.scrollWidth > element.clientWidth
        );
      }),
    )
    .toBe(true);
  const horizontalLayout = () =>
    markdown.evaluate((node) => {
      const { x, width } = node.getBoundingClientRect();
      const viewport = node.closest('#messages')!;
      return { x, width, overflow: viewport.scrollWidth - viewport.clientWidth, scroll: viewport.scrollLeft };
    });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    if (width === 1440) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.getByRole('button', { name: 'Open workspace panel' }).click();
      await expect(page.getByRole('navigation', { name: 'Conversation tree' })).toBeVisible();
    }
    const before = await horizontalLayout();
    expect(before.overflow).toBe(0);
    await list.click();
    await shell.click();
    await expect.poll(horizontalLayout).toEqual(before);
    const output = shellCard.locator('pre').last();
    await expect(output).toContainText(longLine);
    await expect
      .poll(() => output.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeGreaterThan(0);
    await shell.click();
    await list.click();
  }
  await expect(page.locator('[data-message-role] .overlay')).toHaveCount(0);
  await expect(markdown.locator('img')).toHaveCount(2);
  const artworks = await markdown.locator('img').all();
  const textIcon = await artworks[0]!.evaluate((img) => (img as HTMLImageElement).src);
  const textAsset = await page.request.get(textIcon);
  expect(textAsset.ok()).toBe(true);
  expect(await textAsset.body()).toEqual(
    readFileSync('packages/client/ui-primitives/public/file-icons/text.svg'),
  );
  for (const artwork of artworks) {
    await expect(artwork).toHaveAttribute('data-file-type-icon', '');
    await expect(artwork).toHaveAttribute('src', textIcon);
    await expect
      .poll(() => artwork.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth > 0))
      .toBe(true);
  }
  await expect(page.getByText('A tool note')).toBeVisible();
  const tasks = page.locator('[data-message-role]').getByRole('checkbox');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toBeChecked();
  await expect(tasks.last()).not.toBeChecked();
  await expect(tasks.first()).toBeDisabled();
  await expect(tasks.last()).toBeDisabled();
  await expect(page.locator('[data-message-role] input')).toHaveCount(2);
  await expect(listCard.locator('[data-disclosure-header]').first()).toContainText('Done');
  await expect(reasonHeader).toHaveText('Reasoning');
  await expect(reasoning.locator('p')).toBeHidden();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toHaveText('Inspect the workspace first.');
  await expect(reasoning.locator('p')).toBeVisible();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toBeHidden();
  expect(failures.some((message) => message.includes('conversation.tool-view (bad-renderer)'))).toBe(true);
  expect(unhandled).toEqual([]);
  await expect(page.locator('body')).toHaveAttribute('data-active-failed-renderers', '0');
  expect(JSON.stringify(mock.requests[0])).toContain('Markdown links with workspace-relative paths');
  await expect(markdown.getByRole('link', { name: 'External' })).toHaveAttribute('target', '_blank');
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  const sampleTab = panel.getByRole('tab', { name: 'Sample File.txt', exact: true });
  await markdown.getByRole('link', { name: 'Sample file', exact: true }).click();
  await expect(panel.getByText('Assistant link preview', { exact: true })).toBeVisible();
  await markdown.getByRole('link', { name: 'Same file', exact: true }).click();
  await expect(sampleTab).toHaveCount(1);
  await expect(sampleTab).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(markdown).toBeVisible();
  await expect(execution).toHaveAttribute('data-open', 'true');
  await expect(executionHeader).toHaveText('Execution details');
  await expect(execution.getByRole('link', { name: 'intermediate file' })).toBeVisible();

  const prompt = page.getByRole('textbox', { name: 'Message' });
  await prompt.fill('Add latest notes. ' + 'More workspace details. '.repeat(300));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Added notes', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'completed');
  await prompt.fill('  /compact  ');
  await prompt.press('Enter');
  const checkpoint = page.getByText('Context compacted', { exact: true });
  const checkpointHeading = page.getByRole('heading', { name: 'Goal and constraints' });
  await expect(checkpoint).toBeVisible();
  await expect(checkpointHeading).toBeHidden();
  await checkpoint.click();
  await expect(checkpointHeading).toBeVisible();
  await page.reload();
  await expect(checkpoint).toBeVisible();
  await checkpoint.click();
  await expect(checkpointHeading).toBeVisible();
});

test('keeps process cards open when parallel tools finish out of order', async ({ page, launch }) => {
  const names = ['first_probe', 'second_probe'];
  const { host, root } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.role === 'user'
        ? { text: 'Checking in parallel', tools: names.map((tool) => ({ tool, args: {} })) }
        : 'Parallel checks complete',
    prepare(paths, root) {
      writePlugin(
        paths.plugins,
        'parallel-probes',
        `
        import { existsSync } from 'node:fs';
        import { join } from 'node:path';
        import { setTimeout } from 'node:timers/promises';

        export const inject = ['harnessTools'];
        export const apply = (ctx) => {
          for (const name of ${JSON.stringify(names)}) {
            const release = join(${JSON.stringify(root)}, name);
            ctx.harnessTools.register({
              name,
              access: 'always',
              description: 'Wait for the browser test to release this call.',
              parameters: { type: 'object', properties: {} },
              isConcurrencySafe: () => true,
              async execute(_args, { signal }) {
                while (!existsSync(release)) await setTimeout(10, undefined, { signal });
                return { state: 'finished', content: [{ type: 'text', text: name }] };
              },
            });
          }
        };
        `,
      );
      addWebProfileEntries(paths, [
        { insert: [{ id: 'parallel-probes', name: '../../plugins/parallel-probes/plugin.js' }] },
      ]);
    },
  });
  await openApp(page, host);
  await page.getByRole('textbox', { name: 'Message' }).fill('Run the parallel checks');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const execution = page.locator('[data-execution]');
  const cards = execution.locator('[data-tool-call]');
  const namesInOrder = cards.locator('[data-disclosure-row] > strong');
  const first = cards.filter({ has: page.getByText('first probe', { exact: true }) });
  try {
    await expect(cards.filter({ hasText: 'Running' })).toHaveCount(2);
    await expect(namesInOrder).toHaveText(['first probe', 'second probe']);
    await first.locator('[data-disclosure-row]').click();
    writeFileSync(join(root, 'second_probe'), '');
    await expect(namesInOrder).toHaveText(['second probe', 'first probe']);
    await expect(execution).toHaveAttribute('data-open', 'true');
    await expect(first).toHaveAttribute('data-open', 'true');
  } finally {
    for (const name of names) writeFileSync(join(root, name), '');
  }
  await expect(page.getByText('Parallel checks complete', { exact: true })).toBeVisible();
});
