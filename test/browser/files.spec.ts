import { expect, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installClientFixture } from '../support/plugin-fixture.ts';
import {
  addWebProfileEntries,
  browserTest as test,
  openApp,
  patchSettings,
  reloadApp,
} from '../support/browser.ts';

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
  await reloadApp(page);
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
  const fixture = (name: string) => readFileSync(new URL('../fixtures/' + name, import.meta.url));
  const original = fixture('preview.docx'),
    updated = fixture('preview-updated.docx');
  const workbook = fixture('preview.xlsx'),
    presentation = fixture('preview.pptx');
  const pdf = fixture('preview.pdf'),
    updatedPdf = fixture('preview-updated.pdf');
  const { host, paths } = await launch({
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace', 'docs');
      mkdirSync(cwd, { recursive: true });
      for (const name of ['unknown.bin', 'custom.special', 'archive.tar.special'])
        writeFileSync(join(cwd, name), raw);
      for (const [name, data] of [
        ['native.docx', original],
        ['native.docx.pdf', pdf],
        ['next.docx', updated],
        ['next.docx.pdf', updatedPdf],
        ['book.xlsx', workbook],
        ['slides.pptx', presentation],
        ['slides.pptx.pdf', pdf],
        ['raw.pdf', pdf],
      ] as const)
        writeFileSync(join(cwd, name), data);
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
  const example = async (name: string) => {
    const details = page
      .locator('details')
      .filter({ has: page.getByText('More document examples', { exact: true }) });
    await details.locator('summary').click();
    await details.getByRole('button', { name, exact: true }).click();
    await details.locator('summary').click();
  };
  const events = page.locator('output[aria-label="Preview events"]');
  const expectPdf = async (view: Locator, expected: Buffer) => {
    await expect(view.getByText('PDF Office: application/pdf, %PDF-1.7', { exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await view.getByRole('link', { name: 'Download converted PDF' }).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('converted.pdf');
    expect(readFileSync(await saved.path())).toEqual(expected);
  };
  const expectOriginal = async (view: Locator, expected: Buffer) => {
    await expect(view.getByRole('status', { name: 'Original byte count' })).toHaveText(
      String(expected.length),
    );
    await expect(
      view.getByText('Native Office: ' + [...expected.subarray(0, 8)].join(','), { exact: true }),
    ).toBeVisible();
  };
  const doc = await open('native.docx');
  await expectOriginal(doc, original);
  await expect(doc.getByRole('button', { name: 'Browse document parent' })).toHaveAttribute(
    'title',
    /docs[\/]native\.docx$/,
  );
  await doc.getByRole('button', { name: 'Keep native callback' }).click();
  writeFileSync(join(paths.home, 'default-workspace', 'docs', 'native.docx'), updated);
  writeFileSync(join(paths.home, 'default-workspace', 'docs', 'native.docx.pdf'), updatedPdf);
  await doc.getByRole('button', { name: 'Reload native Office' }).click();
  await expectOriginal(doc, updated);
  await page.getByRole('button', { name: 'Report stale failure' }).click();
  await expectOriginal(doc, updated);
  await doc.getByRole('button', { name: 'Use Office fallback' }).click();
  await expectPdf(doc, updatedPdf);
  await expect(doc.getByRole('button', { name: 'Reload native Office' })).toBeVisible();
  const download = page.waitForEvent('download');
  await doc.getByRole('button', { name: 'Download file' }).click();
  expect(readFileSync(await (await download).path())).toEqual(updated);
  await example('Disable PDF conversion');
  await expect(doc.getByText('Preview unavailable for this file.', { exact: true })).toBeVisible();
  await expect(doc.getByRole('button', { name: 'Reload native Office' })).toBeVisible();
  await example('Enable PDF conversion');
  await expectPdf(doc, updatedPdf);
  await doc.getByRole('button', { name: 'Refresh file' }).click();
  await expectOriginal(doc, updated);
  await page.getByRole('button', { name: 'Unload native viewer' }).click();
  await expectPdf(doc, updatedPdf);
  await expect(doc.getByRole('button', { name: 'Reload native Office' })).toBeVisible();
  await page.getByRole('button', { name: 'Restore native viewer' }).click();
  await expectOriginal(doc, updated);
  const book = await open('book.xlsx');
  await book.getByRole('button', { name: 'Use Office fallback' }).click();
  await expect(book.getByRole('status', { name: 'Original byte count' })).toHaveText(String(workbook.length));
  await expect(book.getByRole('region', { name: 'Spreadsheet Office' })).toBeVisible();
  const slides = await open('slides.pptx');
  await slides.getByRole('button', { name: 'Use Office fallback' }).click();
  await expectPdf(slides, pdf);
  await expectPdf(await open('raw.pdf'), pdf);
  const custom = await open('custom.special');
  await expect(custom.getByText('Custom document: 0,1,2,255', { exact: true })).toBeVisible();
  const choice = custom.getByRole('combobox', { name: 'Document viewer' });
  const customBody = custom.getByRole('region', { name: 'Custom document' });
  const customAction = custom.getByRole('button', { name: 'Reload fixture.hex' });
  await expect(customBody).toHaveAttribute('data-renderer', 'fixture.hex');
  await expect(customAction).toHaveAttribute(
    'data-revision',
    (await customBody.getAttribute('data-revision')) ?? '',
  );
  await customAction.click();
  await expect(custom.getByText('Custom document: 0,1,2,255', { exact: true })).toBeVisible();
  await choice.click();
  await custom.getByRole('option', { name: 'Alternate document', exact: true }).click();
  await expect(custom.getByRole('region', { name: 'Alternate document' })).toHaveAttribute(
    'data-renderer',
    'fixture.text',
  );
  await expect(custom.getByRole('button', { name: 'Reload fixture.text' })).toBeVisible();
  await choice.click();
  await custom.getByRole('option', { name: 'Hex inspector', exact: true }).click();
  await example('Unload custom viewer');
  await expect(custom.getByRole('region', { name: 'Alternate document' })).toBeVisible();
  await example('Restore custom viewer');
  await expect(customBody).toBeVisible();
  const compound = await open('archive.tar.special');
  await expect(compound.getByRole('region', { name: 'Compound document' })).toHaveAttribute(
    'data-renderer',
    'fixture.compound',
  );
  await expect(compound.getByRole('button', { name: 'Reload fixture.compound' })).toBeVisible();

  await example('Open memory one');
  const firstMemory = panel.getByRole('tabpanel', { name: 'memory-one.special', exact: true });
  const firstBody = firstMemory.getByRole('region', { name: 'Custom document' });
  await expect(firstBody).toContainText('Custom document: 111,110,101');
  const memoryRecord = await firstBody.getAttribute('data-record');
  expect(memoryRecord).toBeTruthy();
  const memoryRevision = await firstBody.getAttribute('data-revision');
  const navigation = Number(await firstBody.getAttribute('data-navigation'));
  await example('Open memory two');
  const secondMemory = panel.getByRole('tabpanel', { name: 'memory-two.special', exact: true });
  const secondBody = secondMemory.getByRole('region', { name: 'Custom document' });
  await expect(secondBody).toContainText('Custom document: 115,101,99,111,110,100');
  await expect(secondBody).toHaveAttribute('data-record', memoryRecord!);
  await expect(secondBody).toHaveAttribute('data-navigation', String(navigation + 1));
  await expect(secondBody).not.toHaveAttribute('data-revision', memoryRevision!);
  await expect(firstMemory).toHaveCount(0);
  await expect(events).toContainText('view-ended:' + memoryRecord);
  await expect(events).not.toContainText('record-ended:' + memoryRecord);
  await panel.getByRole('button', { name: 'Close tab memory-two.special', exact: true }).click();
  await expect(events).toContainText('record-ended:' + memoryRecord);

  await panel.getByRole('tab', { name: 'native.docx', exact: true }).click();
  await panel.getByRole('button', { name: 'Close tab native.docx', exact: true }).click();
  writeFileSync(join(paths.home, 'default-workspace', 'docs', 'native.docx'), original);
  writeFileSync(join(paths.home, 'default-workspace', 'docs', 'native.docx.pdf'), pdf);
  await page.getByRole('button', { name: 'Unload native viewer' }).click();
  await example('Hold next conversion');
  await example('Open fixed Office');
  const fixed = panel.getByRole('tabpanel', { name: 'Replaceable document', exact: true });
  await expect(fixed.getByText('Loading preview…', { exact: true })).toBeVisible();
  await expect(events).toContainText(/held:\d+/);
  const held = (await events.textContent())!.match(/held:(\d+)/)![1]!;
  const fixedRecord = await fixed
    .getByRole('button', { name: 'Browse document parent' })
    .getAttribute('data-record');
  expect(fixedRecord).toBeTruthy();
  await expect(fixed.getByRole('button', { name: 'Reload native Office' })).toBeVisible();
  await example('Replace fixed Office');
  await expectPdf(fixed, updatedPdf);
  await expect(events).toContainText('released:' + held);
  await expect(fixed.getByRole('button', { name: 'Browse document parent' })).toHaveAttribute(
    'data-record',
    fixedRecord!,
  );
  await expect(fixed.getByRole('status', { name: 'Document record' })).toHaveText(fixedRecord + ':2');
  await example('Release conversions');
  await expect(events).toContainText('completed:' + held + ':true');
  await expectPdf(fixed, updatedPdf);
  await expect(events).not.toContainText('record-ended:' + fixedRecord);
  const replacementRevision = await fixed.getByRole('status', { name: 'Action revision' }).textContent();
  await example('Replace fixed Office');
  await expect(fixed.getByRole('status', { name: 'Document record' })).toHaveText(fixedRecord + ':3');
  await expect(fixed.getByRole('status', { name: 'Action revision' })).not.toHaveText(replacementRevision!);
  await expectPdf(fixed, updatedPdf);
  await fixed.getByRole('button', { name: 'Close document record' }).click();
  await expect(fixed).toHaveCount(0);
  await expect(events).toContainText('record-ended:' + fixedRecord);
  await page.getByRole('button', { name: 'Restore native viewer' }).click();
  await open('native.docx');
  await expectOriginal(doc, original);
  const suspendedRecord = await doc
    .getByRole('region', { name: 'Native Office' })
    .getAttribute('data-record');
  await patchSettings(host, [{ id: 'file-preview', disabled: true }]);
  await expect(doc).toHaveCount(0);
  await expect(events).toContainText('record-ended:' + suspendedRecord);
  await patchSettings(host, [{ id: 'file-preview', disabled: false }]);
  await expectOriginal(doc, original);
  await expect(doc.getByRole('region', { name: 'Native Office' })).toHaveAttribute(
    'data-record',
    suspendedRecord!,
  );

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
  await panel.getByRole('tab', { name: 'custom.special', exact: true }).click();
  await expect(customBody).toBeVisible();
  await expect(custom.getByRole('button', { name: 'Show file navigator' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Unload native viewer' })).toBeVisible();
  await patchSettings(host, [{ id: 'ui-files', disabled: false }]);
  await panel.getByRole('tab', { name: 'plain.txt', exact: true }).click();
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
