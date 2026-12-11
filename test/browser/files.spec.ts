import { expect, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installClientFixture } from '../support/plugin-fixture.ts';
import { addWebProfileEntries, browserTest as test, openApp, patchSettings } from '../support/browser.ts';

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
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs', 'guide.md'), '\uFEFF' + guideText);
      writeFileSync(join(cwd, 'docs', 'detail file.txt'), largeText);
      writeFileSync(join(cwd, 'other.txt'), 'Parent content');
    },
  });
  const workspace = join(paths.home, 'default-workspace');
  await openApp(page, host);
  await page.getByRole('button', { name: 'Open workspace panel' }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await panel.getByText('docs', { exact: true }).click();
  await panel.getByRole('button', { name: 'guide.md', exact: true }).click();
  const guide = panel.getByRole('tab', { name: 'guide.md', exact: true });
  const preview = panel.getByRole('tabpanel', { name: 'guide.md' });
  await expect(preview.getByRole('heading', { name: 'Guide', exact: true })).toBeVisible();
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
  await expect(preview.locator('.file-preview')).toContainText('[Sibling](./detail%20file.txt)');
  await preview.getByRole('button', { name: 'View rendered', exact: true }).click();
  const sibling = preview.getByRole('link', { name: 'Sibling' });
  await expect(sibling.locator('svg[aria-hidden="true"]')).toBeVisible();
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
    .locator('.ui-diff [data-tone=added]');
  await expect(diff).toHaveText(['+const updated = 1;']);

  await tab('Files').click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await activeTab('update.js');
  const source = panel
    .getByRole('tabpanel', { name: 'update.js', exact: true })
    .locator('.file-accessible-source');
  await expect(source).toHaveText('const updated = 1;');
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const card = (operation: string, status = 'Done') =>
    page
      .locator('.tool-card')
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
  const failed = card('Edit file', 'Failed');
  const openTool = async (item: Locator) => {
    await item.locator('summary').click();
  };
  await openTool(failed);
  await expect(failed.getByText(/Text to replace was not found/)).toBeVisible();
  await expect(failed.getByText(/"newText": "Never applied"/)).toBeVisible();
  await expect(failed.locator('.ui-diff')).toHaveCount(0);

  await page.reload();
  await activeTab('update.js');
  const write = card('Write file');
  await openTool(write);
  await expect(write.locator('pre').first()).toHaveJSProperty('textContent', written);
  const edit = card('Edit file');
  await openTool(edit);
  const preview = edit.locator('.ui-diff');
  await expect(preview.locator('[data-tone=added]').first()).toContainText('␍␊');
  await expect(preview.getByText('… Edit preview truncated.')).toBeVisible();
  await expect(preview).not.toContainText('// end of edit');
});

test('document and Office extensions retain real resources and isolate file-tree occurrences', async ({
  page,
  launch,
}) => {
  const raw = Buffer.from([0, 1, 2, 255]);
  const { host, paths } = await launch({
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace', 'docs');
      mkdirSync(cwd, { recursive: true });
      for (const name of [
        'native.docx',
        'book.xlsx',
        'slides.pptx',
        'raw.pdf',
        'unknown.bin',
        'custom.special',
      ])
        writeFileSync(join(cwd, name), raw);
      writeFileSync(join(cwd, 'plain.txt'), 'A preview survives an unavailable navigator.');
      const folder = join(paths.plugins, 'file-views');
      mkdirSync(folder);
      writeFileSync(join(folder, 'web.js'), readFileSync(resolve('dist/docs/examples/file-views/web.js')));
      installClientFixture(paths, 'file-views');
      addWebProfileEntries(paths, [
        { id: 'conversation', disabled: true },
        { insert: [{ id: 'file-views', name: 'file-views' }] },
      ]);
    },
  });
  await openApp(page, host);
  await patchSettings(host, [{ id: 'conversation', disabled: false }]);
  await expect(page.getByRole('button', { name: 'Open workspace panel', exact: true })).toHaveCount(1);
  await patchSettings(host, [{ id: 'conversation', disabled: true }]);
  const opener = page.getByRole('button', { name: 'Open workspace panel', exact: true });
  await expect(opener).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await opener.click();
  await expect(page.getByRole('dialog', { name: 'Workspace panel', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Open workspace panel', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await expect(panel.getByRole('status', { name: 'Files absolute path' })).toContainText('default-workspace');
  await panel.getByRole('button', { name: 'docs', exact: true }).click();
  await expect
    .poll(() =>
      panel
        .locator('img.file-type-icon')
        .evaluateAll((images) =>
          images.every(
            (image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
  const open = async (name: string) => {
    await panel.getByRole('tab', { name: 'Files', exact: true }).click();
    await panel.getByRole('searchbox', { name: 'Search files', exact: true }).fill('');
    await panel.getByRole('button', { name, exact: true }).click();
    return panel.getByRole('tabpanel', { name, exact: true });
  };
  const doc = await open('native.docx');
  await expect(doc.getByText('Native Office: 0,1,2,255', { exact: true })).toBeVisible();
  await expect(doc.getByRole('button', { name: 'Browse document parent' })).toHaveAttribute(
    'title',
    /docs[\/]native\.docx$/,
  );
  await doc.getByRole('button', { name: 'Keep native callback' }).click();
  writeFileSync(join(paths.home, 'default-workspace', 'docs', 'native.docx'), Buffer.from([0, 4, 5]));
  await doc.getByRole('button', { name: 'Reload native Office' }).click();
  await expect(doc.getByText('Native Office: 0,4,5', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Report stale failure' }).click();
  await expect(doc.getByText('Native Office: 0,4,5', { exact: true })).toBeVisible();
  await doc.getByRole('button', { name: 'Use Office fallback' }).click();
  await expect(doc.getByText('PDF Office: 0,4,5', { exact: true })).toBeVisible();
  await doc.getByRole('button', { name: 'Refresh file' }).click();
  await expect(doc.getByText('Native Office: 0,4,5', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unload native viewer' }).click();
  await expect(doc.getByText('PDF Office: 0,4,5', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Restore native viewer' }).click();
  await expect(doc.getByText('Native Office: 0,4,5', { exact: true })).toBeVisible();
  const book = await open('book.xlsx');
  await book.getByRole('button', { name: 'Use Office fallback' }).click();
  await expect(book.getByText('Spreadsheet Office: 0,1,2,255', { exact: true })).toBeVisible();
  const slides = await open('slides.pptx');
  await slides.getByRole('button', { name: 'Use Office fallback' }).click();
  await expect(slides.getByText('PDF Office: 0,1,2,255', { exact: true })).toBeVisible();
  await expect((await open('raw.pdf')).getByText('PDF Office: 0,1,2,255', { exact: true })).toBeVisible();
  const custom = await open('custom.special');
  await expect(custom.getByText('Custom document: 0,1,2,255', { exact: true })).toBeVisible();
  await custom.getByRole('button', { name: 'Reload custom document' }).click();
  await expect(custom.getByText('Custom document: 0,1,2,255', { exact: true })).toBeVisible();
  const unknown = await open('unknown.bin');
  await expect(unknown.getByRole('button', { name: 'Browse document parent' })).toHaveCount(2);
  await panel.getByRole('button', { name: 'Workspace panel home', exact: true }).click();
  await panel.getByRole('button', { name: 'Extension trees', exact: true }).click();
  const left = panel.getByRole('region', { name: 'Left tree' });
  const right = panel.getByRole('region', { name: 'Right tree' });
  await expect(left.getByText('Left accessory: native.docx', { exact: true })).toBeVisible();
  await expect(right.getByText('Right accessory: docs', { exact: true })).toBeVisible();
  await expect(right.getByRole('button', { name: 'native.docx', exact: true })).toHaveCount(0);
  await right.getByRole('button', { name: 'docs', exact: true }).click();
  await expect(right.getByText('Right accessory: native.docx', { exact: true })).toBeVisible();
  await left.getByRole('button', { name: 'docs', exact: true }).click();
  await expect(left.getByRole('button', { name: 'native.docx', exact: true })).toHaveCount(0);
  await right.getByRole('button', { name: 'native.docx', exact: true }).click();
  await expect(doc).toBeVisible();
  await doc.getByRole('button', { name: 'Show file navigator' }).click();
  const search = doc.getByRole('searchbox', { name: 'Search files' });
  await expect(search).toBeFocused();
  await search.fill('book');
  await expect(doc.getByRole('button', { name: 'book.xlsx', exact: true })).toBeVisible();
  await search.press('Escape');
  await expect(doc.getByRole('button', { name: 'Show file navigator' })).toBeFocused();
  const plain = await open('plain.txt');
  await expect(plain).toContainText('A preview survives an unavailable navigator.');
  await patchSettings(host, [{ id: 'ui-files', disabled: true }]);
  await expect(plain.getByRole('button', { name: 'Show file navigator' })).toHaveCount(0);
  await expect(plain).toContainText('A preview survives an unavailable navigator.');
  await patchSettings(host, [{ id: 'ui-files', disabled: false }]);
  await expect(plain.getByRole('button', { name: 'Show file navigator' })).toBeVisible();
  await expect(plain).toContainText('A preview survives an unavailable navigator.');
  const authorization = { Authorization: 'Bearer ' + host.token };
  const workspaceResponse = await page.request.get(host.url + '/api/workspaces', { headers: authorization });
  const [{ id: workspaceId }] = await workspaceResponse.json();
  const firstResponse = await page.request.post(host.url + '/api/sessions', {
    headers: authorization,
    data: { workspaceId },
  });
  const secondResponse = await page.request.post(host.url + '/api/sessions', {
    headers: authorization,
    data: { workspaceId },
  });
  expect(firstResponse.status()).toBe(201);
  expect(secondResponse.status()).toBe(201);
  const first = (await firstResponse.json()).id as string;
  const second = (await secondResponse.json()).id as string;
  const requested: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/files/tree') && url.searchParams.has('sessionId'))
      requested.push(url.searchParams.get('sessionId')!);
  });
  await page.getByRole('button', { name: 'Select session ' + second, exact: true }).click();
  await page.getByRole('button', { name: 'Files for ' + first, exact: true }).click();
  const selectedFiles = () =>
    panel.getByRole('tabpanel', { name: 'Files', exact: true }).filter({ visible: true });
  await expect(selectedFiles().getByRole('status', { name: 'Explorer scope' })).toHaveText(first);
  await expect.poll(() => requested.includes(first)).toBe(true);
  await page.getByRole('button', { name: 'Files for ' + second, exact: true }).click();
  await expect(selectedFiles().getByRole('status', { name: 'Explorer scope' })).toHaveText(second);
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(3);
  await panel.getByRole('button', { name: 'Workspace panel home', exact: true }).click();
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await expect(selectedFiles().getByRole('status', { name: 'Explorer scope' })).toHaveText(second);
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(3);
  await page.getByRole('button', { name: 'Files for ' + first, exact: true }).click();
  await page.reload();
  await expect(selectedFiles().getByRole('status', { name: 'Explorer scope' })).toHaveText(first);
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(3);
  await panel.getByRole('button', { name: 'Close tab Files', exact: true }).nth(1).click();
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(2);
  await panel.getByRole('tab', { name: 'native.docx', exact: true }).click();
  await patchSettings(host, [{ id: 'file-views', disabled: true }]);
  await expect(page.getByRole('button', { name: 'Unload native viewer' })).toHaveCount(0);
  await expect(doc.getByText('Preview unavailable for this file.', { exact: true })).toBeVisible();
});

async function expectActiveTab(tabs: Locator, name: string) {
  const active = tabs.getByRole('tab', { name, exact: true, selected: true });
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.getByRole('button', { name: `Close tab ${name}`, exact: true })).toBeInViewport({
    ratio: 0.99,
  });
}
