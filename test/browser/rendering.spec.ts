import { expectPresent } from '../support/required.ts';
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { checkpointFixture } from '../support/mock-provider.ts';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { writeClientFixture, installClientFixture, writePlugin } from '../support/plugin-fixture.ts';

interface BindingProbe {
  record: { injected: number; aborted: number };
  footer: { injected: number; aborted: number };
}

declare global {
  var __bindingProbe: BindingProbe | undefined;
}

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
      if (last?.role === 'user')
        return {
          tool: 'ls',
          args: { path: '.' },
          text: 'Checking the workspace.',
          thinking: 'Inspect first.',
        };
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
        import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
        export const apply = (ctx) => {
          contributeFrontend(ctx, 'browser', 'binding-probe/frontend/browser');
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
  const executions = page.locator('[data-execution]');
  const firstToolGroup = executions.nth(1);
  const active = executions.last();
  const header = (group: typeof executions) => group.locator('[data-disclosure-row]').first();
  await expect(executions).toHaveCount(3);
  await expect(page.locator('[data-execution][data-open=true]')).toHaveCount(1);
  await expect(
    page.locator(
      '[data-message-row=assistant] > [data-execution], [data-message-row=assistant] > [data-message-role=assistant]',
    ),
  ).toHaveText([
    'Execution details',
    'Checking the workspace.',
    'Execution details',
    'Waiting for the probe.',
    /Execution details/,
  ]);
  await expect(active).toHaveAttribute('data-open', 'true');
  await expect(record).toHaveCount(0);
  await header(firstToolGroup).click();
  await expect(record).toHaveText('record:0');
  await expect(footers).toHaveCount(1);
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
  await header(active).click();
  await expect(active.locator('[data-execution-parts]')).toHaveCount(0);
  const other = await page.context().newPage();
  try {
    await openApp(other, host);
    const fresh = other.locator('[data-execution]');
    const expectFresh = async () => {
      await expect(fresh).toHaveCount(3);
      await expect(fresh.last()).toHaveAttribute('data-open', 'true');
      await expect(fresh.locator('[data-execution-parts]')).toHaveCount(1);
      expect(await other.evaluate(() => globalThis.__bindingProbe?.record.injected)).toBe(0);
    };
    await expectFresh();
    await other.reload();
    await expectFresh();
  } finally {
    await other.close();
    returnTool();
    releaseModel();
  }
  await expect(page.getByText('Probe complete', { exact: true })).toBeVisible();
  await expect(footers).toHaveCount(2);
  await expect(active).toHaveAttribute('data-open', 'false');
  await expect(firstToolGroup).toHaveAttribute('data-open', 'true');
  const beforeRename = await probeStats();
  await page.getByRole('button', { name: 'Probe binding', exact: true }).hover();
  await page.getByRole('button', { name: 'Rename Probe binding' }).click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Renamed probe');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.locator('#viewTitle')).toHaveText('Renamed probe');
  await expect(record).toHaveText('record:1');
  await expect(footers.first()).toHaveText('footer:1');
  expect(await probeStats()).toEqual(beforeRename);
  await page.reload();
  await expect(executions).toHaveCount(3);
  await expect(page.locator('[data-execution][data-open=true]')).toHaveCount(0);
  await expect(executions.locator('[data-execution-parts]')).toHaveCount(0);
  await expect(record).toHaveCount(0);
});

test('renders Markdown, tool output and checkpoint records in history', async ({ page, launch }) => {
  const longLine = 'x'.repeat(1200);
  const longPath = 'x'.repeat(160) + '.txt';
  const longPattern = '(?:A second tool result|' + 'z'.repeat(400) + ')';
  const summaryGate = Promise.withResolvers<void>();
  const thinkingNext = Promise.withResolvers<void>();
  const thinkingDone = Promise.withResolvers<void>();
  const firstThought = 'Inspect the workspace first.';
  const nextThought = '\n' + 'Review the existing files. '.repeat(320) + 'Ready to list the directory.';
  let settleListing!: () => void;
  let continueTools!: () => void;
  const toolsReady = new Promise<void>((resolve) => {
    continueTools = resolve;
  });
  const finalReady = Promise.withResolvers<void>();
  const finalMarkdown = [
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
  const { host, mock } = await launch({
    reply: async ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.content.startsWith('Add latest notes')) return 'Added notes';
      if (last.content.startsWith('Write a continuation checkpoint')) {
        await summaryGate.promise;
        return checkpointFixture;
      }
      if (last.role === 'user')
        return {
          tool: 'ls',
          args: { path: '.' },
          text: 'Checking the workspace ([intermediate file](<docs/Sample File.txt>)).',
          ...(last.content.startsWith('Show a result')
            ? {
                thinking: (async function* () {
                  yield firstThought;
                  await thinkingNext.promise;
                  yield nextThought;
                  await thinkingDone.promise;
                })(),
              }
            : {}),
          callId: 'reused-tool',
        };
      if (last.role === 'tool' && last.content.split('\n').includes('sample.txt')) {
        await toolsReady;
        return {
          tools: [
            { tool: 'read', args: { path: longPath, offset: 1, limit: 1 } },
            { tool: 'grep', args: { pattern: longPattern, path: '.', glob: 'sample.txt' } },
            { tool: 'shell', args: { command: 'echo ' + longLine } },
          ],
        };
      }
      await finalReady.promise;
      return finalMarkdown;
    },
    prepare(paths, root) {
      const release = join(root, 'settle-listing');
      settleListing = () => writeFileSync(release, '');
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, longPath), 'Wide listing');
      writeFileSync(join(cwd, 'sample.txt'), 'A second tool result');
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs', 'Sample File.txt'), 'Assistant link preview');
      const folder = writePlugin(
        paths.plugins,
        'bad-renderer',
        `
    import { existsSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    export const inject = ["harnessSessions"];
    import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
    export const apply = (ctx) => {
          contributeFrontend(ctx, 'browser', 'bad-renderer/frontend/browser');
          ctx.on("runs/tool-result", async (_content, { sessionId, tool }) => {
            if (tool !== 'ls') return;
            const records = ctx.harnessSessions.records(sessionId, {
              pluginId: 'bad-renderer', instanceId: 'bad-renderer'
            });
            await records.append({}, { kind: 'progress', title: 'Tool progress record' });
            for (let index = 0; index < 24; index++)
              await records.append({}, { kind: 'progress', title: 'Progress entry ' + index });
            while (!existsSync(${JSON.stringify(release)}))
              await setTimeout(10, undefined, { signal: ctx.fiber.signal });
          });
        };
    `,
      );
      writeClientFixture(
        folder,
        `
    import { useEffect, useState } from "react";
    import { ToolCard } from '@catyugu/mini-harness/tool-presentation/frontend/browser';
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
        yield ctx.miniSlots.register({ name: 'conversation.tool-view', key: 'ls', priority: -1, locale: 'common' }, ToolCard);
        yield ctx.miniSlots.register({ name: 'conversation.tool-view', key: 'ls', priority: -2 }, BrokenOutput);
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
  const readCard = toolCard('read');
  const grepCard = toolCard('grep');
  const list = listCard.locator('[data-disclosure-row]').first();
  const shell = shellCard.locator('[data-disclosure-row]').first();
  const groups = history.locator('[data-execution]');
  const thinkingGroup = groups.first();
  const execution = groups.nth(1);
  const executionHeader = execution.locator('[data-disclosure-row]').first();
  const thinkingHeader = thinkingGroup.locator('[data-disclosure-row]').first();
  const reasoning = page.locator('[data-reasoning]');
  const reasonHeader = reasoning.locator('[data-disclosure-row]');
  try {
    const preview = reasoning.locator('[data-disclosure-preview]');
    try {
      await expect(preview).toHaveText(firstThought);
      await reasonHeader.click();
      await expect(preview).toHaveCount(0);
      thinkingNext.resolve();
      await expect(reasoning.locator('p')).toContainText('Ready to list the directory.');
      await reasonHeader.click();
      await expect(preview).toHaveText(/Ready to list the directory\.$/);
      await expect(history.locator('[data-message-row=assistant] [role=group]')).toHaveCount(0);
    } finally {
      thinkingNext.resolve();
      thinkingDone.resolve();
    }
    await expect(groups).toHaveCount(2);
    await expect(thinkingGroup).toHaveAttribute('data-open', 'false');
    await expect(thinkingGroup.locator('[data-execution-parts]')).toHaveCount(0);
    await expect(execution).toHaveAttribute('data-open', 'true');
    await expect(execution.getByText('Progress entry 23', { exact: true })).toBeAttached();
    const scroller = execution.locator('[data-execution-parts]').locator('..');
    const expectFollowing = () =>
      expect
        .poll(() =>
          scroller.evaluate((node) => ({
            capped: node.clientHeight <= Math.min(400, innerHeight / 2),
            overflowing: node.scrollHeight > node.clientHeight,
            following: node.scrollHeight - node.clientHeight - node.scrollTop <= 24,
          })),
        )
        .toEqual({ capped: true, overflowing: true, following: true });
    // Settle only after the pending card has scrolled off the top. It then moves to the tail.
    await expect(listCard).toHaveAttribute('data-state', 'pending');
    await expectFollowing();
    settleListing();
    await expect(listCard).toHaveAttribute('data-state', 'finished');
    await expectFollowing();
    await expect(history.locator('[data-message-row=assistant] [role=group]')).toHaveCount(0);
    const intermediateLink = history.getByRole('link', { name: 'intermediate file' });
    await expect(executionHeader).toHaveText('Execution details');
    await expect(intermediateLink).toBeVisible();
    await intermediateLink.click();
    await expect(
      page.getByRole('complementary', { name: 'Workspace panel' }).getByText('Assistant link preview'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close workspace panel' }).click();
    await list.click();
    const scrollInner = (bottom: boolean) =>
      scroller.evaluate(async (node, bottom) => {
        node.scrollTop = bottom ? node.scrollHeight : 0;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      }, bottom);
    await scrollInner(false);
    continueTools();
    await expect(shellCard).toContainText('Done');
    await expect(scroller).toHaveJSProperty('scrollTop', 0);
    await scrollInner(true);
    await shell.click();
    await expectFollowing();
  } finally {
    settleListing();
    continueTools();
    finalReady.resolve();
  }
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copyFinal = async () => {
    const copy = history
      .locator('[data-message-row=assistant]')
      .getByRole('button', { name: 'Copy message', exact: true });
    await copy.click();
    await expect
      .poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n')))
      .toBe(finalMarkdown);
  };
  await expect(groups).toHaveCount(2);
  await expect(page.locator('[data-execution][data-open=true]')).toHaveCount(0);
  await expect(groups.locator('[data-execution-parts]')).toHaveCount(0);
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await copyFinal();
  await thinkingHeader.click();
  await executionHeader.click();
  await expect(execution.locator('[data-execution-parts]').locator('..')).toHaveJSProperty('scrollTop', 0);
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
    await expect(shellCard.locator('[data-disclosure-preview]')).toHaveText('echo ' + longLine);
    await expect(readCard.locator('[data-disclosure-preview]')).toContainText(longPath);
    await expect(readCard.locator('[data-disclosure-preview]')).toContainText('L1 +1');
    await expect(grepCard.locator('[data-disclosure-preview]')).toHaveText(longPattern + ' · . · sample.txt');
    for (const card of [readCard, grepCard]) {
      await card.locator('[data-disclosure-row]').click();
      await expect(card.locator('[data-disclosure-preview]')).toHaveCount(0);
    }
    await expect(readCard).toContainText('Wide listing');
    await expect(grepCard).toContainText('A second tool result');
    await expect.poll(horizontalLayout).toEqual(before);
    for (const card of [readCard, grepCard]) await card.locator('[data-disclosure-row]').click();
    await expect(reasoning.locator('[data-disclosure-preview]')).toHaveText(/^Inspect the workspace first\./);
    await list.click();
    await shell.click();
    await expect(shellCard.locator('[data-disclosure-preview]')).toHaveCount(0);
    await expect.poll(horizontalLayout).toEqual(before);
    const output = shellCard.locator('pre').last();
    await expect(output).toContainText(longLine);
    await expect.poll(() => output.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await shell.click();
    await list.click();
  }
  await expect(page.locator('[data-message-role] .overlay')).toHaveCount(0);
  await expect(markdown.locator('img')).toHaveCount(2);
  for (const artwork of await markdown.locator('img').all()) {
    await expect(artwork).toHaveAttribute('data-file-type-icon', '');
    await expect(artwork).toHaveAttribute('src', /\/assets\/text-[\w-]+\.svg$/);
    await expect
      .poll(() => artwork.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth > 0))
      .toBe(true);
  }
  await expect(page.getByText('A tool note')).toBeVisible();
  const tasks = page.locator('[data-message-role]').getByRole('checkbox');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toBeChecked();
  await expect(tasks.last()).not.toBeChecked();
  for (const task of [tasks.first(), tasks.last()]) await expect(task).toBeDisabled();
  await expect(page.locator('[data-message-role] input')).toHaveCount(2);
  await expect(listCard.locator('[data-disclosure-header]').first()).toContainText('Done');
  await expect(reasoning.locator('[data-disclosure-preview]')).toHaveText(/^Inspect the workspace first\./);
  await expect(reasoning.locator('p')).toBeHidden();
  await reasonHeader.click();
  await expect(reasonHeader).toHaveText('Thinking');
  await expect(reasoning.locator('p')).toHaveText(firstThought + nextThought);
  await expect(reasoning.locator('p')).toBeVisible();
  const thoughtView = thinkingGroup.locator('[data-execution-parts]').locator('..');
  const headerOffset = () =>
    reasonHeader.evaluate((button) => {
      const view = button.closest('[data-execution-parts]')!.parentElement!;
      return Math.abs(button.getBoundingClientRect().top - view.getBoundingClientRect().top);
    });
  await thoughtView.evaluate((view) => (view.scrollTop = 180));
  await expect(thoughtView).toHaveJSProperty('scrollTop', 180);
  const expectPinned = () => expect.poll(headerOffset).toBeLessThan(2);
  await expectPinned();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toBeHidden();
  await expectPinned();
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
  await expect(groups).toHaveCount(2);
  await expect(groups.locator('[data-execution-parts]')).toHaveCount(0);
  await expect(executionHeader).toHaveText('Execution details');
  await expect(history.getByRole('link', { name: 'intermediate file' })).toBeVisible();
  await copyFinal();
  await thinkingHeader.click();
  await expect(reasoning.locator('[data-disclosure-preview]')).toHaveText(/^Inspect the workspace first\./);

  const prompt = page.getByRole('textbox', { name: 'Message' });
  await prompt.fill('Add latest notes. ' + 'More workspace details. '.repeat(300));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Added notes', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
  await prompt.fill('  /compact  ');
  await prompt.press('Enter');
  try {
    const summary = page.getByLabel('Session status');
    await expect(summary).toContainText('Compacting context');
    await expect(summary).toHaveAttribute('data-state', 'running');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await expect(summary.locator('time')).toHaveText(/^[1-9]\d* s$/);
    await page.reload();
    await expect(summary).toContainText('Compacting context');
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await expect(stop).toBeVisible();
    await prompt.fill('Add latest notes after cancellation');
    await page.locator('#composer input[type=file]').setInputFiles({
      name: 'draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Keep this attachment'),
    });
    const attachment = page.getByRole('button', { name: 'Remove draft.txt' });
    await expect(attachment).toBeVisible();
    await expect(stop).toBeEnabled();
    await prompt.press('Enter');
    await expect(send).toHaveCount(0);
    await expect(prompt).toHaveText('Add latest notes after cancellation');
    await stop.click();
    await expect(send).toBeEnabled();
    await expect(prompt).toHaveText('Add latest notes after cancellation');
    await expect(attachment).toBeVisible();
  } finally {
    summaryGate.resolve();
  }
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Added notes', { exact: true })).toHaveCount(2);
  await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
  await prompt.fill('/compact');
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
