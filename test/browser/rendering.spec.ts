import { expectPresent } from '../support/required.ts';
import { expect } from '@playwright/test';
import { build, buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { checkpointFixture } from '../support/mock-provider.ts';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { installClientFixture, writePlugin } from '../support/plugin-fixture.ts';

test('renders and freezes Markdown blocks across streamed chunks', async ({ page }) => {
  const require = createRequire(import.meta.url);
  const vendor = { katex: 'katex', marked: 'marked', purify: 'dompurify' };
  const bundle = await build({
    entryPoints: ['packages/client/ui-markdown/tests/rendering.fixture.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    write: false,
    plugins: [
      {
        name: 'markdown-vendor',
        setup(build) {
          build.onResolve({ filter: /^\.\/vendor\/(katex|marked|purify)\.ts$/ }, ({ path }) => {
            const name = path.slice('./vendor/'.length, -3) as keyof typeof vendor;
            return { path: require.resolve(vendor[name]) };
          });
        },
      },
    ],
  });
  await page.setContent('<div id="viewRoot"></div>');
  await page.addScriptTag({ content: expectPresent(bundle.outputFiles[0], 'Markdown fixture bundle').text });
  await expect(page.locator('#markdown-localized .markdown')).toBeVisible();
  const result = await page.evaluate(async () => {
    const stream = window.markdownFixture;
    const target = document.querySelector('#markdown-main .markdown')!;
    const rawHtml = '<p class="overlay">Literal &amp; text</p><img src="missing">';
    await stream.append('# Heading\r');
    const heading = target.firstElementChild;
    await stream.append(
      '\n\r\nA<br> **bold** [reference][later].\r\n\r\n' + rawHtml + '\r\n\r\n```js\r\nconst value = 1;\r',
    );
    const openFence = target.querySelector('pre code')?.textContent?.trimEnd();
    await stream.append('\n```\r\n\r\n| Column |\r\n| --- |\r\n| Item |\r\n\r\n- [x] Ready\r\n\r\n');
    const code = target.querySelector('pre code');
    await stream.append('[later]: https://example.test\r\n\r\n[Unsafe](javascript:void(0))');
    const preview = {
      heading: target.querySelector('h1')?.textContent,
      retainedHeading: heading === target.firstElementChild,
      retainedCode: code === target.querySelector('pre code'),
      literalInline: target.querySelector('p')?.textContent,
      literalBlock: target.textContent?.includes(rawHtml),
      strong: target.querySelector('strong')?.textContent,
      openFence,
      copy: target.querySelector('button')?.getAttribute('aria-label'),
      table: target.querySelector('.markdown-table table td')?.textContent,
      task: target.querySelector('input:checked:disabled') !== null,
      sanitized: target.querySelector('img, .overlay, a[href]') === null,
      fenceWrapper: target.querySelector('figure[data-fence-language="js"] > .code-block code') === code,
    };
    await stream.reset();
    await stream.append('A new stream');
    const afterReset = target.textContent?.trim();
    await stream.render('A<br>B\n\n' + rawHtml);
    await stream.translate();
    const chinese = document.querySelector('#markdown-localized .markdown')!;
    const custom = document.querySelector('#markdown-caller-labels .markdown')!;
    const result = {
      preview,
      afterReset,
      localized: {
        copy: chinese.querySelector('button')?.getAttribute('aria-label'),
        table: chinese.querySelector('.markdown-table')?.getAttribute('aria-label'),
      },
      callerLabels: {
        copy: custom.querySelector('button')?.getAttribute('aria-label'),
        table: custom.querySelector('.markdown-table')?.getAttribute('aria-label'),
      },
      finalized: {
        lineBreak: target.querySelector('p > br') !== null,
        sanitized: target.querySelector('img, .overlay') === null,
      },
    };
    await stream.dispose();
    return {
      ...result,
      disposed: document.getElementById('viewRoot')?.childElementCount === 0 && stream.subscriptions() === 0,
    };
  });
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
      fenceWrapper: true,
    },
    afterReset: 'A new stream',
    localized: { copy: '复制', table: 'Markdown 表格' },
    callerLabels: { copy: 'Copy reasoning', table: 'Markdown 表格' },
    finalized: { lineBreak: true, sanitized: true },
    disposed: true,
  });
});

test('composes scoped slots and factory occurrences with committed resource ownership', async ({ page }) => {
  const bundle = buildSync({
    entryPoints: ['packages/client/ui-slots/tests/composition.fixture.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    write: false,
  });
  await page.setContent('<div id="viewRoot"></div>');
  await page.addScriptTag({
    content: expectPresent(bundle.outputFiles[0], 'composition fixture bundle').text,
  });
  await expect(page.getByText('Suspended', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.slotFixture.stats().acquisitions)).toBe(0);
  await expect(page.getByText('Wrapped suspended', { exact: true })).toBeVisible();
  await expect(page.getByTestId('once-child')).toHaveCount(1);
  await page.getByTestId('once-child').click();
  await expect(page.getByTestId('once-child')).toHaveText('once-child:1');
  expect(await page.evaluate(() => window.slotFixture.stats().liveChildren)).toBe(1);
  expect(await page.evaluate(() => window.slotFixture.stats().childAcquisitions)).not.toContain(
    'abandoned-child',
  );
  await expect(page.getByTestId('first')).toHaveText('first:one:0');
  await expect(page.getByTestId('second')).toHaveText('second:one:0');
  await expect(page.getByText('Unselected detail', { exact: true })).toHaveCount(0);
  await expect(page.getByText('local:root', { exact: true })).toHaveCount(3);
  await expect(page.getByTestId('inline')).toHaveText('inline:2');
  await expect(page.getByTestId('inline').locator(':scope > span')).toHaveCount(2);
  await expect(page.getByText('Undeclared child rejected', { exact: true })).toBeVisible();
  await expect(page.getByText('third:two:alternate', { exact: true })).toBeVisible();
  await page.getByTestId('first').click();
  await expect(page.getByTestId('first')).toHaveText('first:one:1');
  await expect(page.getByTestId('second')).toHaveText('second:one:0');
  expect(await page.evaluate(() => window.slotFixture.stats().liveLocals)).toBe(1);
  await page.getByTestId('fail-local').click();
  await expect(page.getByTestId('third')).toHaveText('third:two:0');
  await expect(page.getByTestId('first')).toHaveText('first:one:1');
  await expect(page.getByText('local:root', { exact: true })).toHaveCount(3);
  expect(await page.evaluate(() => window.slotFixture.stats().liveLocals)).toBe(0);
  await expect(
    page.locator('[data-layer="exact"] > [data-layer="inner"] > [data-testid="wrapped"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId('wrapped')).toHaveCount(1);
  await page.evaluate(() => window.slotFixture.exactWrapper());
  await expect(
    page.locator('[data-layer="wildcard"] > [data-layer="inner"] > [data-testid="wrapped"]'),
  ).toHaveCount(1);
  await page.getByTestId('fail-wrapper').click();
  await expect(page.getByTestId('once-child')).toHaveCount(1);
  await expect(page.getByTestId('fail-wrapper')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats().liveChildren)).toBe(1);
  await page.evaluate(() => window.slotFixture.commit());
  await expect(page.getByTestId('resource')).toHaveText('A:A:0');
  await page.getByTestId('resource').click();
  await page.evaluate(() => window.slotFixture.resource('B'));
  await expect(page.getByTestId('resource')).toHaveText('B:B:1');
  await page.getByTestId('resource').click();
  expect(await page.evaluate(() => window.slotFixture.stats())).toMatchObject({
    acquisitions: 1,
    liveBindings: 1,
    clicked: 'B',
    loads: ['A', 'B'],
  });
  await page.evaluate(() => window.slotFixture.request('one', 'confirm'));
  await expect(page.getByRole('button', { name: 'Answer:one:confirm' })).toBeVisible();
  await page.getByTestId('answer-one').click();
  await expect(page.getByTestId('answer-one')).toHaveAttribute('data-count', '1');
  const sources = await page.evaluate(() => window.slotFixture.stats());
  await page.evaluate(() => window.slotFixture.unrelated(true));
  await page.getByTestId('answer-one').click();
  await expect(page.getByTestId('answer-one')).toHaveAttribute('data-count', '2');
  await page.evaluate(() => window.slotFixture.unrelated(false));
  await page.getByTestId('answer-one').click();
  await expect(page.getByTestId('answer-one')).toHaveAttribute('data-count', '3');
  expect(await page.evaluate(() => window.slotFixture.stats())).toMatchObject({
    sourceAcquisitions: sources.sourceAcquisitions,
    sourceReleases: sources.sourceReleases,
  });
  await expect(page.getByText('Composer:one', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Composer:two', { exact: true })).toBeVisible();
  await page.evaluate(() => window.slotFixture.request('two', 'different'));
  await expect(page.getByRole('button', { name: 'Answer:two:different' })).toBeVisible();
  await page.evaluate(() => window.slotFixture.request('one', 'urgent decision'));
  await expect(page.getByRole('button', { name: 'Urgent:one:urgent decision' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Answer:one:urgent decision' })).toHaveCount(0);
  await page.evaluate(() => window.slotFixture.request('one'));
  await expect(page.getByText('Composer:one', { exact: true })).toBeVisible();
  await page.evaluate(() => window.slotFixture.capture());
  await expect(page.getByText('Cross occurrence rejected', { exact: true })).toBeVisible();
  await expect(page.getByText('Outside occurrence rejected', { exact: true })).toBeVisible();
  await expect(page.getByTestId('escaped-sibling')).toHaveCount(0);
  await expect(page.getByTestId('escaped-root')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats().liveDefaultLocals)).toBe(3);
  await page.evaluate(() => window.slotFixture.first(false));
  await expect(page.getByTestId('first')).toHaveCount(0);
  await page.evaluate(() => window.slotFixture.capture());
  await expect(page.getByTestId('escaped-root')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats().liveDefaultLocals)).toBe(2);
  await page.evaluate(() => window.slotFixture.first(true));
  await expect(page.getByTestId('first')).toHaveText('first:one:0');
  await page.evaluate(() => window.slotFixture.factory(false));
  await expect(page.getByTestId('first')).toHaveCount(0);
  await page.evaluate(() => window.slotFixture.capture());
  await expect(page.getByTestId('escaped-root')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats().liveDefaultLocals)).toBe(0);
  await page.evaluate(() => window.slotFixture.factory(true));
  await expect(page.getByTestId('first')).toHaveText('first:one:0');
  await page.evaluate(() => window.slotFixture.cancellable());
  await expect(page.getByTestId('cancellable')).toHaveText('cancellable:one:0');
  await expect(page.getByTestId('cancellable-fallback')).toBeVisible();
  await expect(page.getByTestId('cancellable-child')).toBeVisible();
  const cancellation = await page.evaluate(() => window.slotFixture.stats());
  await page.evaluate(() => window.slotFixture.cancelOccurrence());
  await expect(page.getByTestId('cancellable')).toHaveCount(0);
  await expect(page.getByTestId('cancellable-fallback')).toHaveCount(0);
  await expect(page.getByTestId('cancellable-child')).toHaveCount(0);
  await page.evaluate(() => {
    window.slotFixture.cancelOccurrence();
    window.slotFixture.resource('C');
  });
  await expect(page.getByTestId('resource')).toHaveText('C:C:2');
  await expect(page.getByTestId('cancellable')).toHaveCount(0);
  await expect(page.getByTestId('cancellable-fallback')).toHaveCount(0);
  await expect(page.getByTestId('cancellable-child')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats())).toMatchObject({
    defaultAcquisitions: cancellation.defaultAcquisitions,
    defaultReleases: cancellation.defaultReleases + 1,
  });
  await page.evaluate(() => window.slotFixture.host(false));
  await expect(page.locator('main')).toHaveCount(0);
  expect(await page.evaluate(() => window.slotFixture.stats())).toMatchObject({
    liveBindings: 0,
    liveSources: 0,
    liveLocals: 0,
    liveDefaultLocals: 0,
    liveChildren: 0,
  });
  await page.evaluate(() => window.slotFixture.host(true));
  await expect(page.getByRole('button', { name: 'Answer:two:different' })).toBeVisible();
  await expect(page.getByText('Composer:one', { exact: true })).toBeVisible();
  await page.evaluate(() => window.slotFixture.dispose());
  expect(await page.evaluate(() => window.slotFixture.stats())).toMatchObject({
    liveBindings: 0,
    liveSources: 0,
    liveLocals: 0,
    liveDefaultLocals: 0,
    liveChildren: 0,
  });
});

test('renders Markdown, tool output and checkpoint records in history', async ({ page, launch }) => {
  const longLine = 'x'.repeat(1200);
  let holdCheckpoint = false;
  let continueCheckpoint!: () => void;
  const checkpointReady = new Promise<void>((resolve) => {
    continueCheckpoint = resolve;
  });
  let continueTools!: () => void;
  const toolsReady = new Promise<void>((resolve) => {
    continueTools = resolve;
  });
  const { host, mock } = await launch({
    reply: async ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.content.startsWith('Add latest notes')) return 'Added notes';
      if (last.content.startsWith('Write a continuation checkpoint')) {
        if (holdCheckpoint) await checkpointReady;
        return checkpointFixture;
      }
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
        '<img src=x onerror="alert(1)">',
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
          let imageRecordsWritten = false;
          ctx.on('runs/ended', async ({ sessionId }) => {
            if (imageRecordsWritten) return;
            imageRecordsWritten = true;
            const records = ctx.harnessSessions.records(sessionId, {
              pluginId: 'bad-renderer', instanceId: 'bad-renderer'
            });
            for (const context of ['message', 'trajectory']) await records.append([
              { preview: { name: context + ' record image', width: 20, height: 20,
                url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="blue"/></svg>') } }
            ], { kind: 'image-' + context, title: context + ' image', source: ['data'] });
          });
        };
    `,
      );
      writeFileSync(
        join(folder, 'web.js'),
        `
    import { useEffect, useState } from "react";
    import { jsx } from "react/jsx-runtime";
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
      ctx.miniSlots.register('tool.call.toolview', ctx.miniSlots.factory('tool.call.card', { output: BrokenOutput }), { key: 'ls', priority: 10, metadata: {} });
      const Images = ctx.miniSlots.factory('conversation.record.images');
      for (const context of ['message', 'trajectory']) ctx.miniSlots.register('conversation.record',
        ({ record }) => jsx(Images, { record, context, content: { images: record.content, align: 'start' } }),
        { key: 'bad-renderer:image-' + context, metadata: { placement: 'standalone' } });
      let removeCommand;
      const Command = ctx.miniSlots.bind((_owner, signal) => {
        document.body.dataset.activeCommandViews = String(Number(document.body.dataset.activeCommandViews ?? 0) + 1);
        signal.addEventListener('abort', () => {
          document.body.dataset.activeCommandViews = String(Number(document.body.dataset.activeCommandViews) - 1);
        }, { once: true });
        return { hide: () => removeCommand() };
      }, 'common')(({ command, hide }) => jsx('div', {
        'data-command-view': command.id, 'data-phase': command.phase,
        children: jsx('button', { type: 'button', onClick: hide, children: 'Hide command view' })
      }));
      removeCommand = ctx.miniSlots.register('conversation.chat.commandview', Command, { key: 'compact' });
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
  const shell = toolHeading('Shell command');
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
  await expect(page.getByRole('heading', { name: 'Workspace', exact: true })).toBeVisible();
  await expect(execution).toHaveJSProperty('open', true);
  await executionHeader.click();
  await expect(list).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Workspace', exact: true })).toBeVisible();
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
      const viewport = node.closest('.messages')!;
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
  await expect(page.locator('.message img, .message .overlay')).toHaveCount(0);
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
  expect(failures.length).toBeGreaterThan(0);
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
  await expect(history.getByRole('img', { name: 'message record image', exact: true })).toBeVisible();
  await expect(history.getByRole('img', { name: 'trajectory record image', exact: true })).toBeVisible();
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
  holdCheckpoint = true;
  const usersBeforeCommand = await history.locator('.message.user').count();
  await prompt.fill('  /compact  ');
  await prompt.press('Enter');
  const command = history.locator('[data-command-view]');
  let commandElement;
  try {
    await expect(command).toHaveAttribute('data-phase', 'running');
    commandElement = await command.elementHandle();
  } finally {
    continueCheckpoint();
  }
  await expect(command).toHaveAttribute('data-phase', 'done');
  await expect(command).toHaveCount(1);
  expect(
    await commandElement!.evaluate((element) => element === document.querySelector('[data-command-view]')),
  ).toBe(true);
  await expect(history.locator('.message.user')).toHaveCount(usersBeforeCommand);
  const visibleRows = await history.locator('.message-list > *').count();
  await history.getByRole('button', { name: 'Hide command view' }).click();
  await expect(command).toHaveCount(0);
  await expect(history.locator('.message-list > *')).toHaveCount(visibleRows - 1);
  await expect(page.locator('body')).toHaveAttribute('data-active-command-views', '0');
  const checkpoint = page.getByText('Context compacted', { exact: true });
  const checkpointHeading = page.getByRole('heading', { name: 'Goal and constraints' });
  await expect(checkpoint).toBeVisible();
  await expect(checkpointHeading).toBeHidden();
  await checkpoint.click();
  await expect(checkpointHeading).toBeVisible();
  await page.reload();
  await expect(command).toHaveAttribute('data-phase', 'done');
  await expect(command).toHaveCount(1);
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
  const namesInOrder = cards.locator('summary .ui-record-label');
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

test('native conversation composition preserves navigation, text gestures and resident composer owners', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    entryPoints: ['packages/client/conversation/tests/semantics.fixture.tsx'],
    define: { 'import.meta.url': JSON.stringify('http://fixture.test/conversation.js') },
    outfile: 'conversation-fixture.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    write: false,
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.setContent('<div id="viewRoot"></div>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  await page.addStyleTag({ path: 'packages/client/conversation/src/browser/conversation/style.css' });
  await page.addStyleTag({
    content: `
    :root { --space:8px; --ink:#222; --muted:#666; --surface:white; --border:#ddd; --hover:#eee; --focus:#2764cf; --font-body:14px; --font-meta:12px; --font-caption:12px; --line-body:1.5; --line-ui:1.3; --content-width:960px; --control-touch:40px; }
    [hidden] { display:none !important; } body { font:14px sans-serif; }
    .fixture-conversations { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
    .fixture-conversation { display:flex; height:400px; min-width:0; position:relative; }
    .conversation { display:flex; flex:1; flex-direction:column; min-height:0; min-width:0; }
    .fixture-conversation[aria-label=root] { height:270px; max-width:650px; }
  `,
  });
  const first = page.getByRole('region', { name: 'one', exact: true });
  const second = page.getByRole('region', { name: 'two', exact: true });
  const empty = page.getByRole('region', { name: 'empty', exact: true });
  const root = page.getByRole('region', { name: 'root', exact: true });
  await expect(first.getByRole('complementary', { name: 'Aside one' })).toBeVisible();
  await expect(empty.getByRole('complementary', { name: 'Aside empty' })).toHaveCount(1);
  await expect(empty.locator('.welcome > img')).toHaveAttribute('width', '52');
  await expect(empty.locator('.welcome > img')).toHaveAttribute('height', '52');
  expect(await page.evaluate(() => window.conversationSemantics.stats().asides)).toEqual([
    'one',
    'two',
    'empty',
  ]);
  const asideBefore = await first.getByRole('complementary').boundingBox();
  await first.getByRole('region', { name: 'Messages', exact: true }).evaluate((element) => {
    element.scrollTop = 0;
  });
  expect((await first.getByRole('complementary').boundingBox())?.y).toBe(asideBefore?.y);
  await first.getByRole('tab', { name: 'Alpha', exact: true }).click();
  await first.getByRole('button', { name: 'Focus beta' }).click();
  await expect(first.getByText('Beta one')).toBeVisible();
  await expect(first.getByText('one', { exact: true }).last()).toBeVisible();
  await expect(second.getByRole('region', { name: 'Messages', exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'Acknowledge focus' }).click();
  await expect(first.getByText('No focus', { exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'Conversation views', exact: true }).click();
  await first.getByRole('menuitemcheckbox', { name: 'Unpin Alpha', exact: true }).click();
  await expect(second.getByRole('tab', { name: 'Alpha', exact: true })).toHaveCount(0);
  await first.getByRole('menuitem', { name: 'Chat', exact: true }).click();
  await expect(first.getByRole('menu')).toHaveCount(0);
  await expect(first.getByRole('region', { name: 'Messages', exact: true })).toBeVisible();
  await first.getByRole('tab', { name: 'Beta', exact: true }).click();
  await page.evaluate(() => window.conversationSemantics.removeBeta());
  await expect(first.getByRole('region', { name: 'Messages', exact: true })).toBeVisible();
  await expect(first.getByRole('tab', { name: 'Beta', exact: true })).toHaveCount(0);
  await expect(first.locator('[data-mention]')).toHaveCount(16);
  await expect(page.getByRole('region', { name: 'pure', exact: true })).toContainText(
    'Readonly alicefallback',
  );
  await page.evaluate(() => {
    const source = document.querySelector('[aria-label="one"] .user-text')!.firstChild!;
    const range = document.createRange();
    range.setStart(source, 0);
    range.setEnd(source, 5);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect(first.getByRole('dialog', { name: 'Text actions' })).toBeVisible();
  await expect(second.getByRole('dialog', { name: 'Text actions' })).toHaveCount(0);
  await first.getByRole('button', { name: 'Quote selection' }).click();
  expect(await page.evaluate(() => window.conversationSemantics.stats().quote)).toBe('one:Hello');
  await first
    .locator('[data-text-interaction-source]')
    .nth(1)
    .evaluate((element) => {
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
  await first.getByRole('button', { name: 'Quote selection' }).click();
  expect(await page.evaluate(() => window.conversationSemantics.stats().quote)).toBe('one:null');
  await page.evaluate(() => document.getSelection()!.removeAllRanges());
  await expect(first.getByRole('dialog', { name: 'Text actions' })).toHaveCount(0);
  const beforeGesture = await page.evaluate(() => window.conversationSemantics.stats().gestures.length);
  await first
    .locator('.user-text')
    .first()
    .evaluate((element) => {
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
      const range = document.createRange();
      range.setStart(element.firstChild!, 0);
      range.setEnd(element.firstChild!, 5);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }));
    });
  await expect(first.getByRole('dialog', { name: 'Text actions' })).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  expect(await page.evaluate(() => window.conversationSemantics.stats().gestures.length)).toBe(
    beforeGesture + 1,
  );
  await first
    .locator('.user-text')
    .first()
    .evaluate((element) => {
      document.getSelection()!.getRangeAt(0).setEnd(element.firstChild!, 4);
    });
  await expect
    .poll(() => page.evaluate(() => window.conversationSemantics.stats().gestures.length))
    .toBe(beforeGesture + 2);
  const contextPrevented = await second
    .locator('[data-text-interaction-source]')
    .first()
    .evaluate((element) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(contextPrevented).toBe(true);
  await expect(second.getByRole('dialog', { name: 'Text actions' })).toBeVisible();
  await page.evaluate(() => window.conversationSemantics.removeInteraction());
  await expect(second.getByRole('dialog', { name: 'Text actions' })).toHaveCount(0);
  expect(
    await second
      .locator('[data-text-interaction-source]')
      .first()
      .evaluate((element) => {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      }),
  ).toBe(false);
  await page.evaluate(() => window.conversationSemantics.removeMention());
  await expect(first.locator('[data-mention]')).toHaveCount(0);
  await expect(first.locator('.user-text').first()).toContainText('Hello @alice');
  await expect(second.locator('[data-durable-before]')).toHaveCount(2);
  await page.evaluate(() => window.conversationSemantics.pendingInput());
  await expect(second.getByText('Pending input', { exact: true })).toBeVisible();
  await expect(second.locator('[data-durable-before]')).toHaveCount(2);
  await page.evaluate(() => window.conversationSemantics.turn('running'));
  await expect(second.getByText('Intermediate assistant', { exact: true })).toBeVisible();
  await expect(second.locator('[data-turn-tail], [data-assistant-action]')).toHaveCount(0);
  await page.evaluate(() => window.conversationSemantics.turn('completed'));
  await expect(second.locator('[data-turn-tail]')).toHaveText('Tail 1');
  expect(
    await second
      .locator('[data-turn-tail], [data-assistant-action]')
      .evaluateAll((nodes) =>
        nodes.map((node) => (node.hasAttribute('data-turn-tail') ? 'tail' : 'actions')),
      ),
  ).toEqual(['tail', 'actions']);
  await page.evaluate(() => window.conversationSemantics.turn('record-only'));
  await expect(second.locator('[data-turn-tail]')).toHaveText('Tail 0');
  await expect(second.locator('[data-assistant-action]')).toHaveCount(0);
  await page.evaluate(() => window.conversationSemantics.reasoning('Updated root reasoning'));
  await expect(page.getByRole('region', { name: 'pure', exact: true })).toContainText(
    'Updated root reasoning',
  );
  const editor = await empty.getByRole('textbox', { name: 'Message', exact: true }).elementHandle();
  const frame = await empty.locator('[data-frame]').elementHandle();
  await empty.getByRole('textbox', { name: 'Message', exact: true }).fill('First message');
  await empty.getByRole('button', { name: 'Expand activity' }).click();
  await expect(empty.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await expect(empty.getByRole('button', { name: 'Fixture model', exact: true })).toBeHidden();
  await page.evaluate(() => window.conversationSemantics.removeActivity());
  await expect(empty.getByRole('button', { name: 'Fixture model', exact: true })).toBeVisible();
  await empty.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(empty.locator('.message.user')).toContainText('First message');
  expect(
    await editor!.evaluate(
      (element) => element === document.querySelector('[aria-label="empty"] .cm-content'),
    ),
  ).toBe(true);
  expect(
    await frame!.evaluate(
      (element) => element === document.querySelector('[aria-label="empty"] [data-frame]'),
    ),
  ).toBe(true);
  const rootPrompt = root.getByRole('textbox', { name: 'Message', exact: true });
  await expect(rootPrompt).toHaveAccessibleDescription('Caller guidance');
  await page.evaluate(() => window.conversationSemantics.guidance(false));
  await expect(rootPrompt).toHaveAccessibleDescription('Ask anything…');
  await rootPrompt.fill('Workspace A draft');
  await expect(rootPrompt).not.toHaveAttribute('aria-describedby');
  const before = await page.evaluate(() => window.conversationSemantics.stats());
  await page.evaluate(() => window.conversationSemantics.workspace('B'));
  await expect(root.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('');
  await root.getByRole('textbox', { name: 'Message', exact: true }).fill('Workspace B draft');
  await page.evaluate(() => window.conversationSemantics.workspace('A'));
  await expect(root.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('Workspace A draft');
  const after = await page.evaluate(() => window.conversationSemantics.stats());
  expect(after.released.filter((id) => id === 'workspace:A')).toHaveLength(
    before.acquired.filter((id) => id === 'workspace:A').length,
  );
  expect(after.released.filter((id) => id === 'two')).toEqual(before.released.filter((id) => id === 'two'));
  const attachments = root.getByRole('region', { name: 'Controlled attachments' });
  await attachments.getByRole('button', { name: 'Add controlled file' }).click();
  await expect(attachments.getByRole('status')).toHaveText('1/8');
  await expect(attachments).toHaveAttribute('data-loading', 'false');
  await attachments.getByRole('button', { name: 'Reject oversized file' }).click();
  await expect(attachments).toContainText('Files: up to 6 MiB each');
  await expect(attachments.getByRole('button', { name: 'Remove caller.txt' })).toHaveCount(1);
  await page.evaluate(() => window.conversationSemantics.mode('blocked'));
  await expect(attachments).toHaveAttribute('data-drop', 'false');
  await attachments.getByRole('button', { name: 'Add controlled file' }).click();
  await attachments.getByRole('button', { name: 'Remove caller.txt' }).click();
  await expect(attachments.getByRole('button', { name: 'Remove caller.txt' })).toHaveCount(1);
  await expect(root.locator('.cm-content')).toHaveAttribute('contenteditable', 'false');
  await expect(root.getByRole('button', { name: 'Fixture model' })).toBeEnabled();
  await expect(root.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.evaluate(() => window.conversationSemantics.mode('disabled'));
  await expect(root.getByRole('button', { name: 'Fixture model' })).toBeDisabled();
  await page.evaluate(() => window.conversationSemantics.mode('open'));
  await attachments.getByRole('button', { name: 'Remove caller.txt' }).click();
  await expect(attachments.getByRole('status')).toHaveText('0/8');
  await page.evaluate(() => window.conversationSemantics.installMenuProbe());
  const viewMenu = first.getByRole('button', { name: 'Conversation views', exact: true });
  await viewMenu.focus();
  await viewMenu.press('ArrowDown');
  await expect(first.getByRole('menuitem', { name: 'Close probe menu' })).toBeFocused();
  await expect(first.locator('[data-menu-roster]')).toHaveAttribute('data-menu-roster', '2');
  await first.getByRole('menuitem', { name: 'Close probe menu' }).click();
  await expect(viewMenu).toBeFocused();
  expect((await page.evaluate(() => window.conversationSemantics.stats())).menuReleased).toBe(1);
  await viewMenu.click();
  await expect(first.getByRole('menuitem', { name: 'Close probe menu' })).toBeVisible();
  await page.evaluate(() => window.conversationSemantics.removeMenuProbe());
  expect((await page.evaluate(() => window.conversationSemantics.stats())).menuAcquired).toBe(2);
  expect((await page.evaluate(() => window.conversationSemantics.stats())).menuReleased).toBe(2);
  await expect(first.getByRole('menuitem', { name: 'Chat', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(first.getByRole('menuitem', { name: 'Alpha', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(viewMenu).toBeFocused();
  await page.evaluate(() => window.conversationSemantics.installMenuProbe());
  await viewMenu.click();
  await expect(first.getByRole('menuitem', { name: 'Close probe menu' })).toBeFocused();
  await rootPrompt.focus();
  await page.evaluate(() => window.conversationSemantics.removeMenuProbe());
  await expect(rootPrompt).toBeFocused();
  expect((await page.evaluate(() => window.conversationSemantics.stats())).menuReleased).toBe(3);
  await page.evaluate(() => window.conversationSemantics.dispose());
  const disposed = await page.evaluate(() => window.conversationSemantics.stats());
  expect([...disposed.acquired].sort()).toEqual([...disposed.released].sort());
  expect(disposed.frames).toBe(disposed.frameReleases);
  expect(errors).toEqual([]);
});

test('controlled approval cards isolate request replacement and caller decisions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    entryPoints: ['packages/client/approval/tests/card.fixture.tsx'],
    define: { 'import.meta.url': JSON.stringify('http://fixture.test/approval.js') },
    outfile: 'approval-fixture.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    write: false,
  });
  await page.setContent('<div id="viewRoot"></div>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  await page.addStyleTag({ path: 'packages/client/approval/src/browser/style.css' });
  const allow = page.getByRole('button', { name: 'Allow caller request', exact: true });
  const persistent = page.getByRole('button', { name: 'Always allow', exact: true });
  await expect(page.getByText('caller-session:tool-first')).toBeVisible();
  await expect(persistent).toBeEnabled();
  await allow.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  expect(await page.evaluate(() => window.approvalCard.calls())).toEqual(['first:allow']);
  await expect(allow).toBeDisabled();
  await page.evaluate(() => window.approvalCard.request('second', false, true));
  await expect(page.getByRole('heading', { name: 'Request second' })).toBeVisible();
  await expect(persistent).toHaveCount(0);
  await page.evaluate(() => window.approvalCard.settle('first', 'Old request failed'));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(allow).toBeEnabled();
  await allow.click();
  await page.evaluate(() => window.approvalCard.settle('second', 'Retry this request'));
  await expect(page.getByRole('alert')).toHaveText('Retry this request');
  await expect(allow).toBeEnabled();
  await allow.click();
  await page.evaluate(() => window.approvalCard.settle('second'));
  await expect(allow).toBeDisabled();
  await page.evaluate(() => window.approvalCard.request('third', true, false));
  await expect(allow).toBeDisabled();
  await page.evaluate(() => window.approvalCard.request('third', true, true));
  await persistent.click();
  await page.evaluate(() => window.approvalCard.settle('third'));
  await page.evaluate(() => window.approvalCard.request('fourth', false, true));
  const body = page.locator('.approval-card [tabindex="0"]');
  await body.focus();
  await body.press('Escape');
  expect(await page.evaluate(() => window.approvalCard.calls())).toEqual([
    'first:allow',
    'second:allow',
    'second:allow',
    'third:always',
    'fourth:reject',
  ]);
  await page.evaluate(() => window.approvalCard.dispose());
  await expect(page.locator('#viewRoot')).toBeEmpty();
  expect(errors).toEqual([]);
});

test('root image galleries use caller authorization, previews and request lifetimes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    entryPoints: ['packages/client/conversation/tests/gallery.fixture.tsx'],
    define: { 'import.meta.url': JSON.stringify('http://fixture.test/gallery.js') },
    outfile: 'gallery-fixture.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    write: false,
  });
  await page.setContent('<div id="viewRoot"></div>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  await page.addStyleTag({ path: 'packages/client/conversation/src/browser/conversation/style.css' });
  const messageRecord = page.getByRole('region', { name: 'message record', exact: true });
  const trajectoryRecord = page.getByRole('region', { name: 'trajectory record', exact: true });
  await expect(messageRecord).toHaveText('message-session:message:override');
  await expect(trajectoryRecord).toHaveText('trajectory-session:trajectory:override');
  await page.evaluate(() => window.imageGallery.removeMessageOverride());
  await expect(messageRecord.getByRole('img', { name: 'message record image' })).toBeVisible();
  await expect(trajectoryRecord).toHaveText('trajectory-session:trajectory:override');
  await page.evaluate(() => window.imageGallery.removeTrajectoryOverride());
  await expect(trajectoryRecord.getByRole('img', { name: 'trajectory record image' })).toBeVisible();
  await page.evaluate(() => window.imageGallery.removeRecordProducer());
  await expect(messageRecord).toHaveText('message image record');
  await expect(trajectoryRecord).toHaveText('trajectory image record');
  const reference = page.getByRole('region', { name: 'Authorized reference' });
  await expect(reference.getByRole('button', { name: 'Open first' })).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => window.imageGallery.settle('first', true));
  await reference.getByRole('button', { name: 'Caller retry' }).click();
  await expect.poll(() => page.evaluate(() => window.imageGallery.requests().length)).toBe(2);
  await page.evaluate(() => window.imageGallery.settle('first'));
  await expect(reference.getByRole('img', { name: 'first', exact: true })).toHaveJSProperty(
    'naturalWidth',
    320,
  );
  await reference.getByRole('button', { name: 'Open first' }).click();
  const dialog = page.getByRole('dialog', { name: 'Caller preview' });
  await expect(dialog.getByRole('img', { name: 'first', exact: true })).toHaveJSProperty('naturalWidth', 320);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(reference.getByRole('button', { name: 'Open first' })).toBeFocused();
  const preview = page.getByRole('region', { name: 'Borrowed preview' });
  await expect(preview.locator('.message-image-gallery')).toHaveAttribute('data-align', 'end');
  await expect(preview.getByRole('button')).toHaveAttribute('data-variant', 'thumbnail');
  await expect(preview.getByRole('img')).toHaveCSS('object-fit', 'contain');
  await page.getByRole('button', { name: 'Open Native route', exact: true }).click();
  expect(await page.evaluate(() => window.imageGallery.opened())).toEqual(['Native route']);
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => window.imageGallery.reference('second'));
  await expect(reference.getByRole('button', { name: 'Open second' })).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => window.imageGallery.reference('third'));
  await expect(reference.getByRole('button', { name: 'Open third' })).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => window.imageGallery.settle('second'));
  await expect(reference.getByRole('img')).toHaveCount(0);
  await page.evaluate(() => window.imageGallery.settle('third'));
  await expect(reference.getByRole('img', { name: 'third', exact: true })).toHaveJSProperty(
    'naturalWidth',
    320,
  );
  expect(
    await page.evaluate(() =>
      window.imageGallery
        .requests()
        .filter((entry) => entry.id !== 'third')
        .every((entry) => entry.aborted),
    ),
  ).toBe(true);
  expect(await page.evaluate(() => window.imageGallery.dispose())).toBe(true);
  expect(await page.evaluate(() => window.imageGallery.requests().every((entry) => entry.aborted))).toBe(
    true,
  );
  await expect(page.locator('#viewRoot')).toBeEmpty();
  expect(errors).toEqual([]);
});
