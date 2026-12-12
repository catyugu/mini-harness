import { expectPresent } from '../support/required.ts';
import { expect } from '@playwright/test';
import type { ReactNode } from 'react';
import { mkdirSync, writeFileSync } from 'node:fs';
import { checkpointFixture } from '../support/mock-provider.ts';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { installClientFixture, writePlugin } from '../support/plugin-fixture.ts';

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
    const { createMarkdownRenderer } = await import(moduleUrl);
    const target = document.createElement('div');
    let language: 'en' | 'zh' = 'en';
    const changes = new Set<() => void>();
    const locale = {
      resolveText: (value: { en: string; zh: string }) => value[language],
      subscribe: (notify: () => void) => {
        changes.add(notify);
        return () => changes.delete(notify);
      },
    };
    const lifetime = new AbortController();
    const stream = createMarkdownRenderer(target, locale, lifetime.signal);
    const rawHtml = '<p class="overlay">Literal &amp; text</p><img src="missing">';
    stream.append('# Heading\r');
    const heading = target.firstElementChild;
    stream.append(
      '\n\r\nA<br> **bold** [reference][later].\r\n\r\n' + rawHtml + '\r\n\r\n```js\r\nconst value = 1;\r',
    );
    const openFence = target.querySelector('pre code')?.textContent?.trimEnd();
    stream.append('\n```\r\n\r\n| Column |\r\n| --- |\r\n| Item |\r\n\r\n- [x] Ready\r\n\r\n');
    const code = target.querySelector('pre code');
    stream.append('[later]: https://example.test\r\n\r\n[Unsafe](javascript:void(0))');
    const preview = {
      heading: target.querySelector('h1')?.textContent,
      retainedHeading: heading === target.firstElementChild,
      retainedCode: code === target.querySelector('pre code'),
      literalInline: target.querySelector('p')?.textContent,
      literalBlock: target.textContent?.includes(rawHtml),
      strong: target.querySelector('strong')?.textContent,
      openFence,
      copy: target.querySelector('button')?.textContent,
      table: target.querySelector('.markdown-table table td')?.textContent,
      task: target.querySelector('input:checked:disabled') !== null,
      sanitized: target.querySelector('img, .overlay, a[href]') === null,
    };
    stream.reset();
    stream.append('A new stream');
    const afterReset = target.textContent?.trim();
    stream.render('A<br>B\n\n' + rawHtml);
    const chinese = document.createElement('div');
    const translated = createMarkdownRenderer(chinese, locale, lifetime.signal);
    translated.render('```\ncode\n```\n\n| A |\n|---|\n| B |');
    language = 'zh';
    for (const notify of changes) notify();
    const result = {
      preview,
      afterReset,
      localized: {
        copy: chinese.querySelector('button')?.textContent,
        table: chinese.querySelector('.markdown-table')?.getAttribute('aria-label'),
      },
      finalized: {
        lineBreak: target.querySelector('p > br') !== null,
        sanitized: target.querySelector('img, .overlay') === null,
      },
    };
    lifetime.abort();
    return {
      ...result,
      disposed: target.childElementCount === 0 && chinese.childElementCount === 0 && changes.size === 0,
    };
  }, '/packages/client/ui-markdown/src/browser/markdown.js');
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
    afterReset: 'A new stream',
    localized: { copy: '复制', table: 'Markdown 表格' },
    finalized: { lineBreak: true, sanitized: true },
    disposed: true,
  });
});

test('binds committed views, selects snapshots and inherits child slot lifetimes', async ({
  page,
  launch,
}) => {
  const { host } = await launch();
  await page.goto(host.url);
  const result = await page.evaluate(
    async ({ binding, slots, registry }) => {
      const { createElement, StrictMode, Suspense, useState } = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { bindView } = await import(binding);
      const { FactorySlot, Slot } = await import(slots);
      const { SlotCore } = await import(registry);
      const lifetime = new AbortController();
      const core = new SlotCore(lifetime.signal, (error: unknown) => {
        throw error;
      });
      core.declare('app.root', 'single');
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
      const localeSnapshot = { revision: 0 };
      let renders = 0;
      let paired = true;
      let viewSignal: AbortSignal | undefined;
      let injectedViewSignal: AbortSignal | undefined;
      const Bound = bindView(
        ({ signal, resource }: { signal: AbortSignal; resource: string }, view: AbortSignal) => {
          injectedViewSignal = view;
          acquired.push(signal);
          leases.set(resource, (leases.get(resource) ?? 0) + 1);
          signal.addEventListener('abort', () => leases.set(resource, leases.get(resource)! - 1), {
            once: true,
          });
          return { hooks: { status: source }, bindingResource: resource };
        },
        ({
          signal,
          resource,
          bindingResource,
          useStatus,
        }: {
          signal: AbortSignal;
          resource: string;
          bindingResource: string;
          useStatus: <T>(select: (value: typeof snapshot) => T) => T;
        }) => {
          renders++;
          paired &&= resource === bindingResource;
          viewSignal = signal;
          const [local, setLocal] = useState(0);
          return createElement(
            'span',
            { 'data-local': local, onClick: () => setLocal(local + 1) },
            useStatus((value) => value.selected).text,
          );
        },
        {
          namespace: 'common',
          face: {
            getSnapshot: () => localeSnapshot,
            subscribe: () => () => {},
            bind: () => (key: string) => key,
            resolveText: (value: string) => value,
            formatError: String,
          },
        },
      );
      const releaseBound = core.register('app.root', Bound);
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
        stableView: viewSignal === beforeReplacement && injectedViewSignal === viewSignal,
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
        { children: { 'dialog.root': { kind: 'list' } } },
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
        getSnapshot: () => [
          { id: 3, key: 'wildcard', children: {}, signal: lifetime.signal, View: () => 'Wildcard' },
          { id: 4, key: 'exact', children: {}, signal: lifetime.signal, View: () => 'Exact' },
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
      core.declare('conversation.composer-view', 'chain');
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

      core.declare('conversation.hero.frame', 'hoc');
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

      const caller = { children: {}, signal: lifetime.signal, registrant: 'test-supplier' };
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
        name: 'models.picker',
        kind: 'factory',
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
      binding: '/packages/client/ui-renderer/src/browser/bind.js',
      slots: '/packages/client/ui-renderer/src/browser/slot.js',
      registry: '/packages/client/ui-slots/src/browser/registry.js',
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

test('keeps bound record and message-footer views across History re-renders', async ({ page, launch }) => {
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
        {},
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
      writeFileSync(
        join(folder, 'web.js'),
        `
        import { useState } from 'react';
        import { jsx } from 'react/jsx-runtime';
        export const inject = ['miniSlots', 'locale'];
        export function apply(ctx) {
          const stats = { record: { injected: 0, aborted: 0 }, footer: { injected: 0, aborted: 0 } };
          globalThis.__bindingProbe = stats;
          function probe(slot, kind, key) {
            const View = ctx.miniSlots.bind((owner) => {
              stats[kind].injected += 1;
              owner.signal.addEventListener('abort', () => { stats[kind].aborted += 1; }, { once: true });
              return {};
            }, function Probe({ signal }) {
              const [clicks, setClicks] = useState(0);
              return jsx('button', {
                className: 'probe-' + kind,
                onClick: () => { if (!signal.aborted) setClicks(clicks + 1); },
                children: kind + ':' + clicks,
              });
            }, 'common');
            ctx.miniSlots.register(slot, View, kind === 'footer' ? { id: key } : { key });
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
  await expect(page.getByText('await probe', { exact: true })).toBeVisible();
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
        {},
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
      writeFileSync(
        join(folder, 'web.js'),
        `
    import { useEffect, useState } from "react";
    export const inject = ["miniSlots"];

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
      ctx.miniSlots.register('conversation.tool-view',
        ({ record, sessionId, renderFactorySlot }) =>
          renderFactorySlot('conversation.tool-card', { record, sessionId }, { slots: { output: BrokenOutput } }),
        { key: 'ls' });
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
  const toolHeading = (name: string) =>
    page.locator('.tool-card summary').filter({ has: page.getByText(name, { exact: true }) });
  const list = toolHeading('ls');
  const shell = toolHeading('shell');
  const execution = history.locator('.execution-group');
  const executionHeader = execution.locator(':scope > summary');
  const reasoning = page.locator('.assistant-reasoning');
  const reasonHeader = reasoning.locator('summary');
  try {
    await expect(execution.locator(':scope > .ui-record-body > *')).toHaveText([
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
  await expect(execution).toHaveJSProperty('open', true);
  await executionHeader.click();
  await expect(list).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await executionHeader.click();
  await expect(list.locator('..')).toHaveJSProperty('open', true);
  await expect(shell).toBeVisible();
  await list.click();
  const markdown = page.locator('.message.markdown').filter({
    has: page.getByRole('heading', { name: 'Workspace', exact: true }),
  });
  await expect(markdown.locator('p .katex math')).toHaveCount(3);
  await expect(markdown.locator('.katex-display math')).toHaveCount(2);
  await expect(markdown.locator('.katex-error')).toHaveText(String.raw`\frac{1}`);
  await expect(markdown.locator('p', { hasText: 'Prices:' })).toHaveText(
    'Prices: $5.00 and $10.00. Escaped: $x$ and \\(not math\\). Use [literal] here.',
  );
  await expect(markdown.getByText('Unfinished math: $x + 1 and (y + 2.', { exact: true })).toBeVisible();
  await expect(markdown.getByText('$$unfinished display', { exact: true })).toBeVisible();
  await expect(markdown.locator('p > code')).toHaveText(['$code$', '\\(code\\)', '$raw$']);
  await expect(markdown.locator('.code-block code')).toHaveText(
    '$code$ and \\(code\\)\n$$code$$\n\\[code\\]',
  );
  const wideMath = markdown.locator('.markdown-math').last();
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
    const output = shell.locator('..').locator('pre').last();
    await expect(output).toContainText(longLine);
    await expect
      .poll(() => output.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeGreaterThan(0);
    await shell.click();
    await list.click();
  }
  await expect(page.locator('.message .overlay')).toHaveCount(0);
  await expect(markdown.locator('img')).toHaveCount(2);
  for (const artwork of await markdown.locator('img').all()) {
    await expect(artwork).toHaveClass('file-type-icon');
    await expect(artwork).toHaveAttribute('src', /\/file-icons\/text\.svg$/);
  }
  await expect(page.getByText('A tool note')).toBeVisible();
  const tasks = page.locator('.message').getByRole('checkbox');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toBeChecked();
  await expect(tasks.last()).not.toBeChecked();
  await expect(tasks.first()).toBeDisabled();
  await expect(tasks.last()).toBeDisabled();
  await expect(page.locator('.message input')).toHaveCount(2);
  await expect(list).toContainText('Done');
  await expect(reasonHeader).toHaveText('Reasoning');
  await expect(reasoning.locator('p')).toBeHidden();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toHaveText('Inspect the workspace first.');
  await expect(reasoning.locator('p')).toBeVisible();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toBeHidden();
  expect(failures.some((message) => message.includes('conversation.tool-card:output (bad-renderer)'))).toBe(
    true,
  );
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
  await expect(execution).toHaveJSProperty('open', true);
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
        {},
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
  const execution = page.locator('.execution-group');
  const cards = execution.locator('.tool-card');
  const namesInOrder = cards.locator('summary > strong');
  const first = cards.filter({ has: page.getByText('first probe', { exact: true }) });
  try {
    await expect(cards.filter({ hasText: 'Running' })).toHaveCount(2);
    await expect(namesInOrder).toHaveText(['first probe', 'second probe']);
    await first.locator('summary').click();
    writeFileSync(join(root, 'second_probe'), '');
    await expect(namesInOrder).toHaveText(['second probe', 'first probe']);
    await expect(execution).toHaveJSProperty('open', true);
    await expect(first).toHaveJSProperty('open', true);
  } finally {
    for (const name of names) writeFileSync(join(root, name), '');
  }
  await expect(page.getByText('Parallel checks complete', { exact: true })).toBeVisible();
});
