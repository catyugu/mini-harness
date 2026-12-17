import { writeClientFixture, installClientFixture } from '../support/plugin-fixture.ts';
import { expect, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';

test('workspace previews follow relative links and restore canonical tabs', async ({ page, launch }) => {
  const guideText = [
    '# Guide',
    '',
    '- [x] Completed task',
    '- [ ] Open task',
    '',
    'Inline math: $x^2$.',
    '',
    '$$',
    'x^2 + y^2 = z^2',
    '$$',
    '',
    '[Sibling](./detail%20file.txt)',
    '[Parent](../other.txt)',
    '[Alias](../docs/../other.txt#section)',
    '[Directory](.%2F)',
  ].join('\n');
  const largeText = ('x'.repeat(255) + '\n').repeat(2047) + 'x'.repeat(255) + 'é after preview\n';
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboardText = () =>
    page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));
  const { host, paths } = await launch({
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      addWebProfileEntries(paths, [{ id: 'conversation', disabled: true }]);
      for (const [id, service] of [
        ['alternate-tree', 'miniFileTree'],
        ['alternate-preview', 'miniFilePreview'],
      ] as const) {
        const folder = join(paths.plugins, id);
        mkdirSync(folder);
        writeClientFixture(
          folder,
          `
          export const provide = ['${service}'];
          export function apply(ctx) {
            ctx.provide('${service}', {
              open(path, scope) { document.body.dataset.opened = typeof path === 'string' ? path : path.path; },
              target(resource) { return {kind: 'tab', owner: resource.workspaceId}; },
            });
          }
        `,
        );
        installClientFixture(paths, id);
        addWebProfileEntries(paths, [
          { insert: [{ id, name: id + '/frontend/browser', runtime: 'browser', disabled: true }] },
        ]);
      }
      mkdirSync(join(cwd, 'docs', 'nested'), { recursive: true });
      writeFileSync(join(cwd, 'docs', 'nested', 'child.txt'), 'Nested content');
      writeFileSync(join(cwd, 'docs', 'guide.md'), '\uFEFF' + guideText);
      writeFileSync(join(cwd, 'docs', 'detail file.txt'), largeText);
      writeFileSync(join(cwd, 'other.txt'), 'Parent content');
    },
  });
  const workspace = join(paths.home, 'default-workspace');
  await openApp(page, host);
  await page.getByRole('button', { name: 'Open workspace panel' }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  const filesEntry = panel.getByRole('button', { name: /Workspace files/ });
  const changesEntry = panel.getByRole('button', { name: /Git changes/ });
  for (const entry of [filesEntry, changesEntry]) {
    const icon = entry.locator('img');
    await expect(icon).toHaveAttribute('src', /\/assets\/icon-[\w-]+\.svg$/);
    await expect.poll(() => icon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  await page.screenshot({ path: 'test-results/workspace-panel-start-after.png' });
  await filesEntry.click();
  const folder = panel.getByRole('button', { name: 'docs', exact: true });
  const guideEntry = panel.getByRole('button', { name: 'guide.md', exact: true });
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await folder.click();
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(guideEntry).toBeVisible();
  const nested = panel.getByRole('button', { name: 'nested', exact: true });
  const child = panel.getByRole('button', { name: 'child.txt', exact: true });
  await expect(child).toHaveCount(0);
  await nested.click();
  await expect(child).toBeVisible();
  await folder.press('Space');
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(guideEntry).toBeHidden();
  await expect(child).toHaveCount(0);
  await folder.press('Enter');
  await expect(nested).toHaveAttribute('aria-expanded', 'true');
  await expect(child).toBeVisible();
  const artwork = guideEntry.locator('img[data-file-type-icon]');
  await expect(artwork).toHaveAttribute('src', /\/assets\/markdown-[\w-]+\.svg$/);
  await expect.poll(() => artwork.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await guideEntry.click();
  const guide = panel.getByRole('tab', { name: 'guide.md', exact: true });
  await expect(guide.locator('img[data-file-type-icon]')).toHaveAttribute(
    'src',
    /\/assets\/markdown-[\w-]+\.svg$/,
  );
  await expect
    .poll(() =>
      guide.evaluate((tab) => {
        const icon = tab.querySelector('img')!.getBoundingClientRect();
        const text = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT).nextNode()!;
        const range = document.createRange();
        range.selectNodeContents(text);
        const label = range.getBoundingClientRect();
        return {
          aligned: Math.abs(icon.top + icon.height / 2 - label.top - label.height / 2) <= 2.5,
          spaced: label.left - icon.right >= 3,
        };
      }),
    )
    .toEqual({ aligned: true, spaced: true });
  const preview = panel.getByRole('tabpanel', { name: 'guide.md' });
  await expect(preview.getByRole('heading', { name: 'Guide' })).toBeVisible();
  await expect(preview.locator('[data-path-label]')).toHaveAttribute('title', 'docs/guide.md');
  await expect(preview.getByRole('checkbox', { checked: true })).toBeDisabled();
  await expect(preview.getByRole('checkbox')).toHaveCount(2);
  await expect(preview.getByRole('checkbox', { checked: false })).toBeDisabled();
  await expect(preview.locator('.katex')).toHaveCount(2);
  const updatedText = guideText + '\n\nUpdated after opening.';
  writeFileSync(join(workspace, 'docs', 'guide.md'), '\uFEFF' + updatedText);
  await preview.getByRole('button', { name: 'Copy file' }).click();
  await expect(preview.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(await clipboardText()).toBe(updatedText);
  const download = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download file' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('guide.md');
  expect(readFileSync(await saved.path(), 'utf8')).toBe('\uFEFF' + updatedText);
  await preview.getByRole('button', { name: 'View source', exact: true }).click();
  await expect(preview.locator('[data-file-source]')).toContainText('[Sibling](./detail%20file.txt)');
  await preview.getByRole('button', { name: 'View rendered', exact: true }).click();
  const sibling = preview.getByRole('link', { name: 'Sibling' });
  const linkIcon = sibling.locator('img[data-file-type-icon]');
  await expect(linkIcon).toHaveAttribute('src', /\/assets\/text-[\w-]+\.svg$/);
  await expect.poll(() => linkIcon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await sibling.click();
  const detail = panel.getByRole('tabpanel', { name: 'detail file.txt' });
  await expect(detail.getByText('Preview shows the first 512 KiB.')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'View source' })).toBeHidden();
  let releaseCopy!: () => void;
  const copyGate = new Promise<void>((resolve) => {
    releaseCopy = resolve;
  });
  await page.route(
    '**/files/download?*',
    async (route) => {
      await copyGate;
      await route.continue();
    },
    { times: 1 },
  );
  const copy = detail.getByRole('button', { name: 'Copy file' });
  try {
    await copy.click();
    await expect(copy).toBeDisabled();
    await detail.getByRole('button', { name: 'Refresh file' }).click();
    await expect(detail.getByText('Preview shows the first 512 KiB.')).toBeVisible();
    await expect(copy).toBeDisabled();
  } finally {
    releaseCopy();
  }
  await expect(detail.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect((await clipboardText()) === largeText).toBe(true);
  await guide.click();
  await panel.getByRole('link', { name: 'Directory', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'detail file.txt', exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Parent' }).click();
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Alias' }).click();
  const parent = panel.getByRole('tab', { name: 'other.txt', exact: true });
  await expect(parent).toHaveCount(1);
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();

  const enable = (id: string, on: boolean) => addWebProfileEntries(paths, [{ id, disabled: !on }]);
  enable('ui-files', false);
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(0);
  await guide.click();
  await panel.getByRole('link', { name: 'Directory', exact: true }).click();
  await expect(panel.getByText('Workspace file browsing is unavailable.')).toBeVisible();
  enable('alternate-tree', true);
  await panel.getByRole('button', { name: 'Browse directory' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'docs');
  enable('alternate-tree', false);
  await expect(panel.getByText('Workspace file browsing is unavailable.')).toBeVisible();
  enable('ui-files', true);
  await panel.getByRole('button', { name: 'Browse directory' }).click();
  const detailFile = panel.getByRole('button', { name: 'detail file.txt', exact: true });
  await expect(detailFile).toBeEnabled();

  enable('file-preview', false);
  await expect(detailFile).toBeDisabled();
  enable('alternate-preview', true);
  await detailFile.click();
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'docs/detail file.txt');
  enable('alternate-preview', false);
  await expect(detailFile).toBeDisabled();
  enable('file-preview', true);
  await detailFile.click();
  await expect(panel.getByText('Preview shows the first 512 KiB.')).toBeVisible();
});

test('file tool cards replay mutations and refresh workspace views', async ({ page, launch }) => {
  const files = [
    'workspace-panel-overview-with-a-long-filename.md',
    'deployment-configuration-reference.txt',
  ] as const;
  const written = 'const updated = 2;\n';
  const longPath = './'.repeat(230) + 'update.js';
  const crlf = 'const updated = 2;\r\n';
  const largeReplacement = 'const updated = 3;\n' + '// padding\n'.repeat(1600) + '// end of edit';
  const { host } = await launch({
    reply: ({ messages }) => {
      const last = messages.at(-1);
      if (last?.role === 'tool') return 'Done';
      if (last?.content === 'Edit twice')
        return {
          tool: 'edit',
          args: {
            path: 'update.js',
            edits: [
              { oldText: written, newText: crlf },
              { oldText: crlf, newText: largeReplacement },
            ],
          },
        };
      if (last?.content === 'Fail to edit')
        return {
          tool: 'edit',
          args: { path: longPath, edits: [{ oldText: 'missing', newText: 'Never applied' }] },
        };
      return { tool: 'write', args: { path: 'update.js', content: written } };
    },
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, 'update.js'), 'const updated = 1;\n');
      for (const file of files) writeFileSync(join(cwd, file), `Content of ${file}\n`);
      execFileSync('git', ['init', '--quiet'], { cwd });
      execFileSync('git', ['add', 'update.js'], { cwd });
    },
  });
  await page.setViewportSize({ width: 1264, height: 900 });
  await openApp(page, host);
  const open = page.getByRole('button', { name: 'Open workspace panel', exact: true });
  await open.click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  const tabs = panel.getByRole('tablist', { name: 'Workspace tabs' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  const home = panel.getByRole('button', { name: 'Workspace panel home', exact: true });
  const close = panel.getByRole('button', { name: 'Close workspace panel', exact: true });
  const activeTab = (name: string) => expectActiveTab(tabs, name);
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  for (const file of files) {
    await tab('Files').click();
    await panel.getByRole('button', { name: file, exact: true }).click();
    await activeTab(file);
  }
  await expect.poll(() => tabs.evaluate((strip) => strip.scrollWidth - strip.clientWidth)).toBeGreaterThan(0);
  await home.click();
  await panel.getByRole('button', { name: /Git changes/ }).click();
  const changes = panel.getByRole('tabpanel', { name: 'Git changes', exact: true });
  await changes.getByRole('button', { name: files[0] }).click();
  await activeTab(`Diff: ${files[0]}`);
  await tab('Git changes').click();
  await changes.getByRole('button', { name: 'update.js' }).click();
  await activeTab('Diff: update.js');
  const diff = panel
    .getByRole('tabpanel', { name: 'Diff: update.js', exact: true })
    .locator('[data-code-block] [data-tone=added]');
  await expect(diff).toHaveText(['+const updated = 1;']);

  await tab('Files').click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await activeTab('update.js');
  const source = panel
    .getByRole('tabpanel', { name: 'update.js', exact: true })
    .locator('[data-file-source] pre');
  await expect(source).toHaveText('const updated = 1;');
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const card = (operation: string, status = 'Done') =>
    page
      .locator('[data-tool-call]')
      .filter({ has: page.getByText(operation, { exact: true }) })
      .filter({ hasText: status });
  await send('Update the file @"update.js"');
  await expect(source).toHaveText('const updated = 2;');
  await tab('Diff: update.js').click();
  await expect(diff.last()).toHaveText('+const updated = 2;');

  await tab('Diff: update.js').press('Home');
  await activeTab('Files');
  await tab('Files').press('End');
  await activeTab('update.js');
  await page.setViewportSize({ width: 1140, height: 900 });
  await expect(panel).toHaveCSS('width', '280px');
  await activeTab('update.js');
  await page.setViewportSize({ width: 1264, height: 900 });
  await expect(panel).toHaveCSS('width', '380px');

  await tabs.evaluate((strip) => (strip.scrollLeft = 0));
  await expect(tab('update.js')).not.toBeInViewport();
  await expect(home).toBeInViewport({ ratio: 0.99 });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await close.click();
  await open.click();
  await activeTab('update.js');

  await send('Edit twice');
  await expect(source).toContainText('const updated = 3;');
  await send('Fail to edit');
  await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
  const groups = page.locator('[data-execution]');
  await expect(groups).toHaveCount(3);
  await expect(groups.last()).toHaveAttribute('data-open', 'false');
  await groups.last().locator('[data-disclosure-row]').first().click();
  const failed = card('edit', 'Failed');
  const pathPreview = failed.locator('[data-disclosure-preview]');
  await expect(pathPreview).toHaveText(longPath);
  await expect(pathPreview).toHaveCSS('text-overflow', 'ellipsis');
  await expect
    .poll(() => pathPreview.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeGreaterThan(0);
  const openTool = async (item: Locator) => {
    await item.locator('[data-disclosure-row]').click();
  };
  await openTool(failed);
  await expect(failed.getByText(/Text to replace was not found/)).toBeVisible();
  await expect(failed.getByText(/"newText": "Never applied"/)).toBeVisible();
  const argumentsBlock = failed.locator('pre').filter({ hasText: longPath }).first();
  await expect(argumentsBlock).toBeVisible();
  await expect
    .poll(() => argumentsBlock.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
  await expect(failed.locator('pre[data-code-block]')).toHaveCount(0);

  await page.reload();
  await activeTab('update.js');
  await expect(groups).toHaveCount(3);
  await groups.nth(0).locator('[data-disclosure-row]').first().click();
  await groups.nth(1).locator('[data-disclosure-row]').first().click();
  const write = card('write');
  await openTool(write);
  await expect(write.locator('pre').first()).toHaveJSProperty('textContent', written);
  const edit = card('edit');
  await openTool(edit);
  const preview = edit.locator('pre[data-code-block]');
  await expect(preview.locator('[data-tone=added]').first()).toContainText('␍␊');
  await expect(preview.getByText('… Edit preview truncated.')).toBeVisible();
  await expect(preview).not.toContainText('// end of edit');
});

async function expectActiveTab(tabs: Locator, name: string) {
  const active = tabs.getByRole('tab', { name, exact: true, selected: true });
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.getByRole('button', { name: `Close tab ${name}`, exact: true })).toBeInViewport({
    ratio: 0.99,
  });
}
